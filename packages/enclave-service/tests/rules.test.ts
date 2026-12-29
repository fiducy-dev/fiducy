import { describe, expect, it } from 'bun:test';

import { encodeJSON } from '@fiducy/enclave-channel';

import { applyRules } from '../src/rules.ts';

const PATH = '/v1/chat/completions';
const body = encodeJSON({ model: 'gpt-5', messages: [] });

function apply(method: string, rules: Parameters<typeof applyRules>[3]) {
  return applyRules('openai', PATH, { method, target: `/openai${PATH}`, headers: [], body }, rules);
}

describe('rules and request methods', () => {
  it('covers every method once the app sets a rule', () => {
    const rules = { allowedModels: ['gpt-5'] };
    expect(apply('POST', rules).ok).toBe(true);
    for (const method of ['GET', 'HEAD', 'DELETE', 'PUT', 'PATCH']) {
      expect(apply(method, rules)).toEqual({ ok: false, error: 'endpoint-not-allowed' });
    }
  });

  it('changes nothing for an app without rules', () => {
    expect(apply('GET', {})).toEqual({ ok: true, value: null });
    expect(apply('POST', {})).toEqual({ ok: true, value: body });
  });
});
