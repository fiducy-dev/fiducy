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

  it('reads each provider recorded answer to a bad key as a refusal', async () => {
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

  it('keeps a restricted key that may not list models', async () => {
    const missingScope = { error: { message: 'Missing scopes: api.model.read', code: null } };
    expect(await checkOpenAIKeyAgainst(401, missingScope)).toBe('accepted');
    expect(await checkOpenAIKeyAgainst(403, { error: { message: 'forbidden' } })).toBe('accepted');
  });

  it('says the provider could not be reached when it rate-limits, fails or is too slow', async () => {
    expect(await checkOpenAIKeyAgainst(429, { error: { message: 'slow down' } })).toBe(
      'unreachable'
    );
    expect(await checkOpenAIKeyAgainst(503, { error: { message: 'down' } })).toBe('unreachable');
    expect(await checkOpenAIKeyAgainst(200, { data: [] }, 1000)).toBe('unreachable');
  });

  it('says the provider could not be reached when nothing answers', async () => {
    const registry = createProviderRegistry({ openai: 'http://127.0.0.1:9' });
    expect(await checkKeyWithProvider(registry.openai, SAMPLE_API_KEY, 500)).toBe('unreachable');
  });
});
