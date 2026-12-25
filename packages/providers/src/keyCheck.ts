import { KEY_CHECK_TIMEOUT_MILLISECONDS, RATE_LIMITED_STATUS } from './constants.ts';

import type { KeyCheck, KeyCheckOutcome, ProviderConfiguration } from './types.ts';
import type { ProviderName } from './types.ts';

function readField(value: unknown, field: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return Object.hasOwn(value, field) ? Reflect.get(value, field) : undefined;
}

function readError(body: unknown, field: string): unknown {
  return readField(readField(body, 'error'), field);
}

function hasInvalidKeyReason(body: unknown): boolean {
  const details = readError(body, 'details');
  if (!Array.isArray(details)) return false;
  return details.some((detail) => readField(detail, 'reason') === 'API_KEY_INVALID');
}

const KEY_CHECKS: Record<ProviderName, KeyCheck> = {
  openai: {
    path: '/v1/models',
    isRefusal: (status, body) => status === 401 && readError(body, 'code') === 'invalid_api_key'
  },
  anthropic: {
    path: '/v1/models?limit=1',
    isRefusal: (status, body) =>
      status === 401 && readError(body, 'type') === 'authentication_error'
  },
  gemini: {
    path: '/v1beta/models?pageSize=1',
    isRefusal: (status, body) => status === 400 && hasInvalidKeyReason(body)
  },
  openrouter: {
    path: '/api/v1/key',
    isRefusal: (status) => status === 401
  }
};

async function readJSON(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function buildKeyCheckHeaders(provider: ProviderConfiguration, apiKey: string): Headers {
  const headers = new Headers(provider.defaultHeaders);
  headers.set(provider.authorizationHeader, provider.formatAuthorization(apiKey));
  return headers;
}

export async function checkKeyWithProvider(
  provider: ProviderConfiguration,
  apiKey: string,
  timeoutMilliseconds = KEY_CHECK_TIMEOUT_MILLISECONDS
): Promise<KeyCheckOutcome> {
  const keyCheck = KEY_CHECKS[provider.name];
  try {
    const response = await fetch(new URL(keyCheck.path, provider.baseURL), {
      headers: buildKeyCheckHeaders(provider, apiKey),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMilliseconds)
    });
    if (response.status === RATE_LIMITED_STATUS || response.status >= 500) return 'unreachable';
    if (keyCheck.isRefusal(response.status, await readJSON(response))) return 'refused';
    return 'accepted';
  } catch {
    return 'unreachable';
  }
}
