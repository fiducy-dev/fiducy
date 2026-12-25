import { afterAll, describe, expect, it, spyOn } from 'bun:test';

import { createLocalKeyWrapper } from '@fiducy/core';
import { createProviderRegistry } from '@fiducy/providers';
import { RATE_LIMITED_API_KEY_MARK, REVOKED_API_KEY_MARK, SAMPLE_API_KEY } from '@fiducy/testing';
import { startMockProvider } from '@fiducy/testing';

import { createMemoryAppDirectory, createMemoryKeyStore } from '../src/memoryStores';
import { createMemoryUsageLedger } from '../src/memoryStores';
import { createGateway } from '../src/router';
import { CHAT_APP, startGatewayHarness } from './harness';

import type { GatewayDependencies } from '../src/types';

const GEMINI_KEY = 'AIzaSyD4fQ9xT2mLw8Kd1Zr6Yb3Hn7Vc0Pq5Js';
const ANTHROPIC_KEY = 'sk-ant-api03-7Hc3Bk8Pz1Ys5UeQw2Lr9Tn4Wd6Mx0Va-Fg';

const mockProvider = startMockProvider();
afterAll(() => mockProvider.server.stop(true));

async function createTestGateway(options: Partial<GatewayDependencies> = {}) {
  return createGateway({
    keyWrapper: createLocalKeyWrapper(crypto.getRandomValues(new Uint8Array(32))),
    keyStore: createMemoryKeyStore(),
    appDirectory: await createMemoryAppDirectory([CHAT_APP]),
    usageLedger: createMemoryUsageLedger(),
    providerRegistry: createProviderRegistry({ openai: mockProvider.baseURL }),
    ...options
  });
}

async function openWidget(provider: string | null, options: Partial<GatewayDependencies> = {}) {
  const gateway = await createTestGateway(options);
  const widgetURL = new URL('http://gateway/widget');
  widgetURL.searchParams.set('app', CHAT_APP.appID);
  widgetURL.searchParams.set('origin', CHAT_APP.allowedOrigins[0] ?? '');
  if (provider !== null) widgetURL.searchParams.set('provider', provider);
  const response = await gateway(new Request(widgetURL.toString()));
  return { status: response.status, text: await response.text() };
}

async function storeKey(body: object, options: Partial<GatewayDependencies> = {}) {
  const gateway = await createTestGateway(options);
  const response = await gateway(
    new Request('http://gateway/keys', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appID: CHAT_APP.appID, ...body })
    })
  );
  const responseBody = (await response.json()) as { message: string };
  return { status: response.status, message: responseBody.message };
}

async function storeKeyThroughHarness(
  harness: Awaited<ReturnType<typeof startGatewayHarness>>,
  apiKey: string,
  provider: string | undefined
) {
  const response = await fetch(`${harness.gatewayURL}/keys`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ appID: CHAT_APP.appID, apiKey, provider })
  });
  const body = (await response.json()) as { data: { keyCheck?: string } | null; message: string };
  return { status: response.status, message: body.message, keyCheck: body.data?.keyCheck };
}

describe('a widget opened for one provider', () => {
  it('names the provider in the label and the placeholder', async () => {
    const widget = await openWidget('openai');
    expect(widget.status).toBe(200);
    expect(widget.text).toContain('>Your OpenAI API key</label>');
    expect(widget.text).toContain('placeholder="Paste your OpenAI key"');
    expect(widget.text).toContain('"provider":"openai"');
  });

  it('refuses a provider it does not know', async () => {
    const widget = await openWidget('mistral');
    expect(widget.status).toBe(400);
    expect(widget.text).toBe('provider must be one of: openai, anthropic, gemini, openrouter');
  });

  it('keeps the generic label when no provider is named', async () => {
    const widget = await openWidget(null);
    expect(widget.status).toBe(200);
    expect(widget.text).toContain('>Your API key</label>');
    expect(widget.text).toContain('placeholder="sk-..."');
  });
});

describe('storing a key for one provider', () => {
  it('seals a key in the right shape', async () => {
    expect((await storeKey({ apiKey: SAMPLE_API_KEY, provider: 'openai' })).status).toBe(201);
  });

  it('refuses a key that belongs to another provider and says whose it is', async () => {
    expect(await storeKey({ apiKey: ANTHROPIC_KEY, provider: 'openai' })).toEqual({
      status: 400,
      message: 'This looks like an Anthropic key. Paste your OpenAI key.'
    });
  });

  it('refuses a pasted environment line without repeating the key', async () => {
    const refusal = await storeKey({
      apiKey: `OPENAI_API_KEY=${SAMPLE_API_KEY}`,
      provider: 'openai'
    });
    expect(refusal.status).toBe(400);
    expect(refusal.message).not.toContain(SAMPLE_API_KEY);
  });

  it('refuses a provider it does not know', async () => {
    const refusal = await storeKey({ apiKey: SAMPLE_API_KEY, provider: 'mistral' });
    expect(refusal.status).toBe(400);
  });

  it('seals any string when no provider is named', async () => {
    expect((await storeKey({ apiKey: ANTHROPIC_KEY })).status).toBe(201);
  });

  it('seals any string on a test gateway with mock providers', async () => {
    const stored = await storeKey(
      { apiKey: 'made up key', provider: 'openai' },
      { mockProviders: true }
    );
    expect(stored.status).toBe(201);
  });
});

describe('asking the provider before sealing', () => {
  it('refuses a key the provider rejects without repeating the key', async () => {
    const harness = await startGatewayHarness();
    const revokedKey = `${SAMPLE_API_KEY}${REVOKED_API_KEY_MARK}`;
    const response = await storeKeyThroughHarness(harness, revokedKey, 'openai');
    harness.stop();
    expect(response.status).toBe(400);
    expect(response.message).toBe(
      'OpenAI says this key is not valid. Copy the whole key again, or make a new one.'
    );
    expect(JSON.stringify(response)).not.toContain(revokedKey);
  });

  it('seals the key and says so when the provider rate-limits the check', async () => {
    const harness = await startGatewayHarness();
    const limitedKey = `${SAMPLE_API_KEY}${RATE_LIMITED_API_KEY_MARK}`;
    const response = await storeKeyThroughHarness(harness, limitedKey, 'openai');
    harness.stop();
    expect(response.status).toBe(201);
    expect(response.keyCheck).toBe('unconfirmed');
    expect(response.message).toContain('OpenAI did not confirm the key');
  });

  it('seals a key the provider accepts', async () => {
    const harness = await startGatewayHarness();
    const response = await storeKeyThroughHarness(harness, GEMINI_KEY, 'gemini');
    harness.stop();
    expect(response).toMatchObject({ status: 201, keyCheck: 'accepted' });
  });

  it('logs that a key was not confirmed and never logs a key', async () => {
    const spies = [spyOn(console, 'log'), spyOn(console, 'warn'), spyOn(console, 'error')];
    const harness = await startGatewayHarness();
    for (const mark of ['', REVOKED_API_KEY_MARK, RATE_LIMITED_API_KEY_MARK]) {
      await storeKeyThroughHarness(harness, `${SAMPLE_API_KEY}${mark}`, 'openai');
    }
    harness.stop();
    const unreachable = createProviderRegistry({ openai: 'http://127.0.0.1:9' });
    const body = { appID: CHAT_APP.appID, apiKey: SAMPLE_API_KEY, provider: 'openai' };
    const stored = await storeKey(body, { providerRegistry: unreachable });
    expect(stored.status).toBe(201);
    const logged = JSON.stringify(spies.flatMap((spy) => spy.mock.calls));
    for (const spy of spies) spy.mockRestore();
    expect(logged).toContain('OpenAI did not confirm a key');
    expect(logged).not.toContain(SAMPLE_API_KEY.slice(0, 16));
  });

  it('asks the provider nothing when no provider is named', async () => {
    const harness = await startGatewayHarness();
    const response = await storeKeyThroughHarness(harness, SAMPLE_API_KEY, undefined);
    harness.stop();
    expect(response).toMatchObject({ status: 201, keyCheck: undefined });
    expect(harness.mockProvider.recordedRequests).toEqual([]);
  });
});
