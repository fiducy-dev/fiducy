import type { CallRules } from '@fiducy/app-share/enclave';
import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { decodeJSON, decodeText, encodeJSON, encodeText, isObject } from '@fiducy/enclave-channel';
import type { ProviderCall } from '@fiducy/enclave-channel';
import { meterRequest } from '@fiducy/providers';
import type { ProviderName } from '@fiducy/providers';

import type { FailureCode } from './types.ts';

const METHODS_WITHOUT_BODY = ['GET', 'HEAD'];
const OTHER_MODEL_FIELDS = ['models', 'preset'];

export function applyRules(
  provider: ProviderName,
  path: string,
  { method, body }: ProviderCall,
  { allowedModels, maximumOutputTokens }: CallRules
): Result<Bytes | null, FailureCode> {
  if (!allowedModels && maximumOutputTokens === undefined) {
    return succeed(METHODS_WITHOUT_BODY.includes(method) ? null : body);
  }
  if (method !== 'POST') return fail('endpoint-not-allowed');

  const metered = meterRequest({
    provider,
    path,
    body: decodeText(body),
    maximumOutputTokens: maximumOutputTokens ?? Number.MAX_SAFE_INTEGER
  });
  if (!metered.ok) {
    return fail(metered.error === 'invalid_body' ? 'malformed' : 'endpoint-not-allowed');
  }
  const content = decodeJSON(body);
  if (allowedModels) {
    const namesOtherModels =
      isObject(content) && OTHER_MODEL_FIELDS.some((name) => name in content);
    if (namesOtherModels || !allowedModels.includes(metered.value.model)) {
      return fail('model-not-allowed');
    }
  }
  const isLimited = maximumOutputTokens !== undefined;
  return succeed(isLimited ? encodeText(metered.value.body) : encodeJSON(content));
}
