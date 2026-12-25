import { afterAll, describe, expect, it } from 'bun:test';

import { REVOKED_API_KEY_MARK, SAMPLE_API_KEY, startMockProvider } from '@fiducy/testing';

import { checkKeyWithProvider, createProviderRegistry } from '../src';

import type { ProviderName } from '../src';

const mockProvider = startMockProvider();
const mockRegistry = createProviderRegistry({
  openai: mockProvider.baseURL,
  anthropic: mockProvider.baseURL,
  gemini: mockProvider.baseURL,
  openrouter: mockProvider.baseURL
});
const PROVIDER_NAMES: ProviderName[] = ['openai', 'anthropic', 'gemini', 'openrouter'];

function startProviderAnswering(status: number, body: object, delayMilliseconds = 0) {
  return Bun.serve({
    port: 0,
    fetch: async () => {
      await Bun.sleep(delayMilliseconds);
      return Response.json(body, { status });
    }
  });
}

async function checkOpenAIKeyAgainst(status: number, body: object, delayMilliseconds = 0) {
  const server = startProviderAnswering(status, body, delayMilliseconds);
  const registry = createProviderRegistry({ openai: `http://localhost:${server.port}` });
  const outcome = await checkKeyWithProvider(registry.openai, SAMPLE_API_KEY, 200);
  server.stop(true);
  return outcome;
}

afterAll(() => mockProvider.server.stop(true));

describe('asking the provider whether a key works', () => {
  it('accepts a working key for every provider', async () => {
    for (const name of PROVIDER_NAMES) {
      expect(await checkKeyWithProvider(mockRegistry[name], SAMPLE_API_KEY)).toBe('accepted');
    }
  });

  it('reads each provider answer to a bad key as a refusal', async () => {
    for (const name of PROVIDER_NAMES) {
      const revokedKey = `${SAMPLE_API_KEY}${REVOKED_API_KEY_MARK}`;
      expect(await checkKeyWithProvider(mockRegistry[name], revokedKey)).toBe('refused');
    }
  });

  it('sends the key the way the provider expects it and asks for nothing that costs tokens', async () => {
    await checkKeyWithProvider(mockRegistry.anthropic, SAMPLE_API_KEY);
    const request = mockProvider.recordedRequests.at(-1);
    expect(request?.path).toBe('/v1/models');
    expect(request?.headers.get('x-api-key')).toBe(SAMPLE_API_KEY);
    expect(request?.headers.get('anthropic-version')).toBe('2023-06-01');
  });

  it('neither refuses nor vouches for a key on an answer it does not know', async () => {
    const missingScope = { error: { message: 'Missing scopes: api.model.read', code: null } };
    expect(await checkOpenAIKeyAgainst(401, missingScope)).toBe('unconfirmed');
    expect(await checkOpenAIKeyAgainst(403, { error: { message: 'forbidden' } })).toBe(
      'unconfirmed'
    );
    expect(await checkOpenAIKeyAgainst(404, {})).toBe('unconfirmed');
  });

  it('leaves the key unconfirmed when the provider rate-limits, fails or is too slow', async () => {
    expect(await checkOpenAIKeyAgainst(429, { error: { message: 'slow down' } })).toBe(
      'unconfirmed'
    );
    expect(await checkOpenAIKeyAgainst(503, { error: { message: 'down' } })).toBe('unconfirmed');
    expect(await checkOpenAIKeyAgainst(200, { data: [] }, 1000)).toBe('unconfirmed');
  });

  it('refuses only on the exact refusal of each provider', async () => {
    const otherAnswers: [ProviderName, number, object][] = [
      ['anthropic', 401, { error: { type: 'permission_error' } }],
      ['gemini', 400, { error: { details: [{ reason: 'INVALID_ARGUMENT' }] } }],
      ['openrouter', 401, {}]
    ];
    for (const [name, status, body] of otherAnswers) {
      const server = startProviderAnswering(status, body);
      const registry = createProviderRegistry({ [name]: `http://localhost:${server.port}` });
      expect(await checkKeyWithProvider(registry[name], SAMPLE_API_KEY)).toBe('unconfirmed');
      server.stop(true);
    }
  });

  it('never follows a redirect with the key', async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => Response.redirect(`${mockProvider.baseURL}/v1/models`)
    });
    const requestCount = mockProvider.recordedRequests.length;
    const registry = createProviderRegistry({ openai: `http://localhost:${server.port}` });
    expect(await checkKeyWithProvider(registry.openai, SAMPLE_API_KEY)).toBe('unconfirmed');
    expect(mockProvider.recordedRequests.length).toBe(requestCount);
    server.stop(true);
  });

  it('leaves the key unconfirmed when nothing answers', async () => {
    const registry = createProviderRegistry({ openai: 'http://127.0.0.1:9' });
    expect(await checkKeyWithProvider(registry.openai, SAMPLE_API_KEY, 500)).toBe('unconfirmed');
  });
});
