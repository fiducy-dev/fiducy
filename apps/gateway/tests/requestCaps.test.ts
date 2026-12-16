import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { createLocalKeyWrapper } from '@fiducy/core';
import { GATEWAY_ERROR_HEADER, GATEWAY_FAILURE_ERROR } from '@fiducy/core';
import { createProviderRegistry } from '@fiducy/providers';
import { OPENAI_STREAM_CHUNKS, SAMPLE_API_KEY } from '@fiducy/testing';
import { answerMockProviderRequest } from '@fiducy/testing';
import { MAXIMUM_REQUEST_BODY_BYTES, PROVIDER_DEADLINE_MESSAGE } from '../src/constants';
import { REQUEST_TOO_LARGE_MESSAGE } from '../src/constants';
import { createMemoryAppDirectory, createMemoryKeyStore } from '../src/memoryStores';
import { createMemoryUsageLedger } from '../src/memoryStores';
import { createGateway } from '../src/router';
import { readStoredHandle } from './responseReaders';

import type { AppRegistration } from '../src/types';

const HAULAGE_APP: AppRegistration = {
  appID: 'app_haulage',
  name: 'Haulage',
  appSecret: 'app_sk_haulage_5Gm7Qd2Xv9Rb3Tn',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: ['https://haulage.example']
};

const ONE_RESERVATION_AT_A_TIME_APP: AppRegistration = {
  ...HAULAGE_APP,
  spendLimits: { dailyDollarLimitPerKey: 0.1, maximumOutputTokens: 100000 }
};

const SILENT_PROVIDER_PATH = '/v1/silent';
const CHAT_PATH = '/openai/v1/chat/completions';
const SLOW_STREAM_PROVIDER_PATH = '/v1/slow-stream';
const TEST_DEADLINE_MILLISECONDS = 300;
const DEADLINE_MARGIN_MILLISECONDS = 500;
const SLOW_CHUNK_GAP_MILLISECONDS = 150;

const encoder = new TextEncoder();
let gatewayURL: string;
let stopGateway: () => void;
let stopProvider: () => void;
let handle: string;

function streamSlowly(): Response {
  const body = new ReadableStream({
    start: async (controller) => {
      for (const chunk of OPENAI_STREAM_CHUNKS) {
        controller.enqueue(encoder.encode(chunk));
        await Bun.sleep(SLOW_CHUNK_GAP_MILLISECONDS);
      }
      controller.close();
    }
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

function startFakeProvider() {
  return Bun.serve({
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      if (path === SILENT_PROVIDER_PATH) return new Promise<Response>(() => {});
      if (path === SLOW_STREAM_PROVIDER_PATH) return streamSlowly();
      return answerMockProviderRequest(path, await request.text());
    }
  });
}

async function startGateway(app: AppRegistration, providerURL: string) {
  const gateway = createGateway({
    keyWrapper: createLocalKeyWrapper(crypto.getRandomValues(new Uint8Array(32))),
    keyStore: createMemoryKeyStore(),
    appDirectory: await createMemoryAppDirectory([app]),
    usageLedger: createMemoryUsageLedger(),
    providerRegistry: createProviderRegistry({ openai: providerURL }),
    providerResponseDeadlineMilliseconds: TEST_DEADLINE_MILLISECONDS
  });
  const server = Bun.serve({ port: 0, fetch: gateway });
  const gatewayURL = `http://localhost:${server.port}`;
  const stored = await fetch(`${gatewayURL}/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appID: app.appID, apiKey: SAMPLE_API_KEY })
  });
  const handle = readStoredHandle(await stored.json());
  return { gatewayURL, handle, stop: () => server.stop(true) };
}

beforeAll(async () => {
  const provider = startFakeProvider();
  const started = await startGateway(HAULAGE_APP, provider.url.toString());
  gatewayURL = started.gatewayURL;
  handle = started.handle;
  stopGateway = started.stop;
  stopProvider = () => provider.stop(true);
});

afterAll(() => {
  stopGateway();
  stopProvider();
});

function callProvider(path: string, body?: string, target = { gatewayURL, handle }) {
  return fetch(`${target.gatewayURL}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${HAULAGE_APP.appSecret}`,
      'content-type': 'application/json',
      'x-key-handle': target.handle
    },
    body:
      body ?? JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Hi' }] })
  });
}

function buildChatBodyOfExactly(totalBytes: number): string {
  const withoutPadding = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: '' }]
  });
  const padding = 'a'.repeat(totalBytes - withoutPadding.length);
  return JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: padding }]
  });
}

describe('capping how large a request body may be', () => {
  it('refuses a body one byte over the limit without reading it', async () => {
    const body = buildChatBodyOfExactly(MAXIMUM_REQUEST_BODY_BYTES + 1);
    expect(body.length).toBe(MAXIMUM_REQUEST_BODY_BYTES + 1);
    const response = await callProvider(CHAT_PATH, body);
    expect(response.status).toBe(413);
    expect(response.headers.get(GATEWAY_ERROR_HEADER)).toBe(GATEWAY_FAILURE_ERROR);
    expect(await response.json()).toEqual({ data: null, message: REQUEST_TOO_LARGE_MESSAGE });
  });

  it('accepts a body one byte under the limit', async () => {
    const body = buildChatBodyOfExactly(MAXIMUM_REQUEST_BODY_BYTES - 1);
    const response = await callProvider(CHAT_PATH, body);
    expect(response.status).toBe(200);
  });
});

describe('capping how long the gateway waits for a provider', () => {
  it('answers 504 when the provider accepts the request and sends nothing', async () => {
    const startedAt = Date.now();
    const response = await callProvider(`/openai${SILENT_PROVIDER_PATH}`);
    const waitedMilliseconds = Date.now() - startedAt;
    expect(response.status).toBe(504);
    expect(response.headers.get(GATEWAY_ERROR_HEADER)).toBe(GATEWAY_FAILURE_ERROR);
    expect(await response.json()).toEqual({ data: null, message: PROVIDER_DEADLINE_MESSAGE });
    expect(waitedMilliseconds).toBeLessThan(
      TEST_DEADLINE_MILLISECONDS + DEADLINE_MARGIN_MILLISECONDS
    );
  });

  it('relays a slow stream that keeps sending for longer than the deadline', async () => {
    const startedAt = Date.now();
    const response = await callProvider(`/openai${SLOW_STREAM_PROVIDER_PATH}`);
    const relayed = await response.text();
    expect(response.status).toBe(200);
    expect(relayed).toBe(OPENAI_STREAM_CHUNKS.join(''));
    expect(Date.now() - startedAt).toBeGreaterThan(TEST_DEADLINE_MILLISECONDS);
  });
});

describe('giving the reservation back when the provider runs out of time', () => {
  it('returns the reserved dollars so a second call still fits the daily limit', async () => {
    const silentProvider = Bun.serve({ port: 0, fetch: () => new Promise<Response>(() => {}) });
    const target = await startGateway(ONE_RESERVATION_AT_A_TIME_APP, silentProvider.url.toString());
    const firstResponse = await callProvider(CHAT_PATH, undefined, target);
    const secondResponse = await callProvider(CHAT_PATH, undefined, target);
    target.stop();
    silentProvider.stop(true);
    expect(firstResponse.status).toBe(504);
    expect(secondResponse.status).toBe(504);
  });
});
