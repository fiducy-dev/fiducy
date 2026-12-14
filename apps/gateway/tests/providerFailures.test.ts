import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { createLocalKeyWrapper } from '@fiducy/core';
import { createProviderRegistry } from '@fiducy/providers';
import { SAMPLE_API_KEY } from '@fiducy/testing';
import { createMemoryAppDirectory, createMemoryKeyStore } from '../src/memoryStores';
import { createMemoryUsageLedger } from '../src/memoryStores';
import { createGateway } from '../src/router';
import { createMemorySpendCounter } from '../src/spendCounters';
import { CUT_STREAM_CHUNKS, CUT_STREAM_USAGE, startCuttingProvider } from './cuttingProvider';

import type { AppRegistration, SpendCharge, SpendCounter } from '../src/types';

const RELAY_APP: AppRegistration = {
  appID: 'app_relaygate',
  name: 'Relaygate',
  appSecret: 'app_sk_relaygate_5Nv7Qd2Mx9Rt4Bp',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: ['https://relaygate.example'],
  spendLimits: {
    dailyDollarLimitPerKey: 5,
    maximumOutputTokens: 100,
    concurrentRequestLimitPerKey: 1
  }
};

const CHAT_PATH = '/openai/v1/chat/completions';
const CHAT_REQUEST = { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Summarise' }] };
const SETTLEMENT_WAIT_MILLISECONDS = 25;

function createSpendRecorder() {
  const memoryCounter = createMemorySpendCounter();
  const amounts: number[] = [];
  const recordAmounts = (charges: SpendCharge[]) => {
    for (const charge of charges) amounts.push(charge.amount);
  };
  const counter: SpendCounter = {
    reserveSpend: async (charges) => {
      const reserved = await memoryCounter.reserveSpend(charges);
      if (reserved.ok) recordAmounts(charges);
      return reserved;
    },
    adjustSpend: async (charges) => {
      recordAmounts(charges);
      await memoryCounter.adjustSpend(charges);
    }
  };
  const addUp = (values: number[]) => values.reduce((total, amount) => total + amount, 0);
  return {
    counter,
    readReservedAmount: () => addUp(amounts.filter((amount) => amount > 0)),
    readOutstandingAmount: () => addUp(amounts)
  };
}

function readStoredHandle(payload: unknown): string {
  if (typeof payload !== 'object' || payload === null || !('data' in payload))
    throw new Error('The gateway answered without a data field');
  const { data } = payload;
  if (typeof data !== 'object' || data === null || !('handle' in data))
    throw new Error('The gateway answered without a handle');
  if (typeof data.handle !== 'string')
    throw new Error('The gateway answered a handle that is not text');
  return data.handle;
}

async function readMessage(response: Response): Promise<string> {
  const payload: unknown = await response.json();
  if (typeof payload !== 'object' || payload === null || !('message' in payload)) return '';
  return typeof payload.message === 'string' ? payload.message : '';
}

async function startScenario() {
  const provider = startCuttingProvider();
  const spending = createSpendRecorder();
  const usageLedger = createMemoryUsageLedger();
  const gateway = createGateway({
    keyWrapper: createLocalKeyWrapper(crypto.getRandomValues(new Uint8Array(32))),
    keyStore: createMemoryKeyStore(),
    appDirectory: await createMemoryAppDirectory([RELAY_APP]),
    usageLedger,
    providerRegistry: createProviderRegistry({ openai: provider.baseURL }),
    spendCounter: spending.counter
  });
  const server = Bun.serve({ port: 0, fetch: gateway });
  const gatewayURL = `http://localhost:${server.port}`;
  const stored = await fetch(`${gatewayURL}/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appID: RELAY_APP.appID, apiKey: SAMPLE_API_KEY })
  });
  const handle = readStoredHandle(await stored.json());
  const stop = () => {
    server.stop(true);
    provider.stop();
  };
  return { gatewayURL, handle, provider, spending, usageLedger, stop };
}

let scenario: Awaited<ReturnType<typeof startScenario>>;

beforeEach(async () => {
  scenario = await startScenario();
});

afterEach(() => scenario.stop());

function callProvider(path: string, body: object) {
  return fetch(`${scenario.gatewayURL}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${RELAY_APP.appSecret}`,
      'x-key-handle': scenario.handle,
      'content-type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

async function readUntilCut(response: Response): Promise<{ text: string; didCut: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The gateway answered without a body');
  const decoder = new TextDecoder();
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { text, didCut: false };
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return { text, didCut: true };
  }
}

describe('a provider the gateway cannot reach', () => {
  it('answers 502 and gives the reserved amount back', async () => {
    scenario.provider.stop();
    const response = await callProvider(CHAT_PATH, CHAT_REQUEST);
    expect(response.status).toBe(502);
    expect(await readMessage(response)).toBe('The provider could not be reached');
    await Bun.sleep(SETTLEMENT_WAIT_MILLISECONDS);
    expect(scenario.spending.readReservedAmount()).toBeGreaterThan(0);
    expect(scenario.spending.readOutstandingAmount()).toBe(0);
  });
});

describe('a provider path the gateway refuses', () => {
  it('answers 400, reaches no provider and reserves nothing', async () => {
    const response = await callProvider('/openai/v1/chat//completions', CHAT_REQUEST);
    expect(response.status).toBe(400);
    expect(await readMessage(response)).toBe('This provider path is not allowed');
    await Bun.sleep(SETTLEMENT_WAIT_MILLISECONDS);
    expect(scenario.provider.receivedPaths).toEqual([]);
    expect(scenario.spending.readReservedAmount()).toBe(0);
  });
});

describe('a provider that stops answering mid-flight', () => {
  it('answers 500 and keeps the reservation when a reply stops early', async () => {
    const response = await callProvider(CHAT_PATH, CHAT_REQUEST);
    expect(response.status).toBe(500);
    expect(await readMessage(response)).toBe('Something went wrong');
    await Bun.sleep(SETTLEMENT_WAIT_MILLISECONDS);
    const reserved = scenario.spending.readReservedAmount();
    expect(reserved).toBeGreaterThan(0);
    expect(scenario.spending.readOutstandingAmount()).toBe(reserved);
    expect(scenario.usageLedger.listEvents()).toEqual([]);
    const next = await callProvider(CHAT_PATH, CHAT_REQUEST);
    expect(next.status).toBe(500);
  });

  it('records the tokens that arrived and keeps the reservation when a stream stops early', async () => {
    const response = await callProvider(CHAT_PATH, { ...CHAT_REQUEST, stream: true });
    expect(response.status).toBe(200);
    const received = await readUntilCut(response);
    expect(received.didCut).toBe(true);
    expect(received.text).toBe(CUT_STREAM_CHUNKS.join(''));
    await Bun.sleep(SETTLEMENT_WAIT_MILLISECONDS);
    const events = scenario.usageLedger.listEvents();
    expect(events.map((event) => event.usage)).toEqual([CUT_STREAM_USAGE]);
    const reserved = scenario.spending.readReservedAmount();
    expect(reserved).toBeGreaterThan(0);
    expect(scenario.spending.readOutstandingAmount()).toBe(reserved);
    const next = await callProvider(CHAT_PATH, { ...CHAT_REQUEST, stream: true });
    expect(next.status).toBe(200);
    expect((await readUntilCut(next)).didCut).toBe(true);
  });
});
