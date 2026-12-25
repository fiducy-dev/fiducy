import { describe, expect, it } from 'bun:test';

import { findKeyFormatProblem, isProviderName } from '../src';

const OPENAI_KEY = 'sk-proj-4fQ9xT2mLw8Kd1Zr6Yb3Hn7Vc0Pq5Js_Ue-Ai';
const ANTHROPIC_KEY = 'sk-ant-api03-7Hc3Bk8Pz1Ys5UeQw2Lr9Tn4Wd6Mx0Va-Fg';
const GEMINI_KEY = 'AIzaSyD4fQ9xT2mLw8Kd1Zr6Yb3Hn7Vc0Pq5Js';
const OPENROUTER_KEY = 'sk-or-v1-4f9e2a7c1b8d3e6f0a5c9b2d7e1f4a8c';

describe('the key format check', () => {
  it('accepts each provider key in its current shape', () => {
    expect(findKeyFormatProblem('openai', OPENAI_KEY)).toBeNull();
    expect(findKeyFormatProblem('openai', 'sk-svcacct-Zr6Yb3Hn7Vc0Pq5Js')).toBeNull();
    expect(findKeyFormatProblem('openai', 'sk-4fQ9xT2mLw8Kd1Zr6Yb3Hn7Vc0Pq5Js')).toBeNull();
    expect(findKeyFormatProblem('anthropic', ANTHROPIC_KEY)).toBeNull();
    expect(findKeyFormatProblem('gemini', GEMINI_KEY)).toBeNull();
    expect(findKeyFormatProblem('gemini', 'AQ.Ab8RN6Kd1Zr6Yb3Hn7Vc0Pq5Js')).toBeNull();
    expect(findKeyFormatProblem('openrouter', OPENROUTER_KEY)).toBeNull();
  });

  it('accepts a prefix it has never seen', () => {
    expect(findKeyFormatProblem('openai', 'xk-future-4fQ9xT2mLw8Kd1Zr6')).toBeNull();
    expect(findKeyFormatProblem('anthropic', 'sk-4fQ9xT2mLw8Kd1Zr6')).toBeNull();
  });

  it('refuses a key with a space or a line break inside', () => {
    expect(findKeyFormatProblem('openai', 'sk-proj-4fQ9 xT2mLw8')).toContain('space or line break');
    expect(findKeyFormatProblem('openai', 'sk-proj-4fQ9\nxT2mLw8')).toContain(
      'space or line break'
    );
  });

  it('refuses a pasted environment line', () => {
    expect(findKeyFormatProblem('openai', `OPENAI_API_KEY=${OPENAI_KEY}`)).toContain('NAME=value');
    expect(findKeyFormatProblem('gemini', `export GEMINI_API_KEY=${GEMINI_KEY}`)).toContain(
      'NAME=value'
    );
  });

  it('refuses a key wrapped in quotes', () => {
    expect(findKeyFormatProblem('anthropic', `"${ANTHROPIC_KEY}"`)).toContain('quotes');
    expect(findKeyFormatProblem('openai', `\u201c${OPENAI_KEY}\u201d`)).toContain('quotes');
  });

  it('refuses a hidden or special character that no request header can carry', () => {
    for (const character of ['\u200b', '\u2013', '\u0007', '\u00e9']) {
      expect(findKeyFormatProblem('openai', `sk-proj-4fQ9${character}xT2mLw8`)).toContain(
        'hidden or special character'
      );
    }
  });

  it('names the provider a key belongs to when it is pasted in the wrong box', () => {
    expect(findKeyFormatProblem('openai', ANTHROPIC_KEY)).toBe(
      'This looks like an Anthropic key. Paste your OpenAI key.'
    );
    expect(findKeyFormatProblem('anthropic', OPENAI_KEY)).toBe(
      'This looks like an OpenAI key. Paste your Anthropic key.'
    );
    expect(findKeyFormatProblem('openrouter', GEMINI_KEY)).toBe(
      'This looks like a Gemini key. Paste your OpenRouter key.'
    );
    expect(findKeyFormatProblem('gemini', OPENROUTER_KEY)).toBe(
      'This looks like an OpenRouter key. Paste your Gemini key.'
    );
  });

  it('knows exactly the four providers', () => {
    expect(['openai', 'anthropic', 'gemini', 'openrouter'].every(isProviderName)).toBe(true);
    expect(isProviderName('mistral')).toBe(false);
    expect(isProviderName('toString')).toBe(false);
  });
});
