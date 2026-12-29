import { describe, expect, it } from 'bun:test';

import { createProviderRegistry, isPathAllowed } from '../src';

const { openai } = createProviderRegistry();

describe('the paths a provider accepts', () => {
  it('accepts plain paths under the prefix, with a query', () => {
    for (const path of [
      '/v1/chat/completions',
      '/v1/models/ft:gpt-5:team::a1',
      '/v1/files?limit=2'
    ]) {
      expect(isPathAllowed(openai, path)).toBe(true);
    }
  });

  it('refuses every path that would be read differently later', () => {
    const paths = ['/v2/x', '/v1/../x', '/v1/%2e%2E/x', '/v1/.%2e/x', '/v1/%2fx', '/v1/%5cx'];
    for (const path of [
      ...paths,
      '/v1/\t../x',
      '/v1/./x',
      '/v1/x#y',
      '/v1/a b',
      '//other.example/v1/'
    ]) {
      expect(isPathAllowed(openai, path)).toBe(false);
    }
  });
});
