import type { Bytes } from '@fiducy/core';

import {
  decodeFields,
  decodeJSON,
  decodeProviderCall,
  encodeFields
} from '@fiducy/enclave-channel';
import {
  encodeJSON,
  encodeProviderCall,
  isListOf,
  isObject,
  isText
} from '@fiducy/enclave-channel';

import { APP_SHARE_LENGTH } from './types.ts';
import type { AppHalfContent, CallRules } from './types.ts';

export function encodeAppHalfContent({ appShare, rules, call }: AppHalfContent): Bytes {
  if (appShare.length !== APP_SHARE_LENGTH) {
    throw new Error(`App share must be ${APP_SHARE_LENGTH} bytes, got ${appShare.length}`);
  }
  if (!isCallRules(rules)) throw new Error('The call rules are not valid');
  const fields = [appShare, encodeJSON(rules)];
  if (call) fields.push(...encodeProviderCall(call));
  return encodeFields(fields);
}

export function decodeAppHalfContent(encoded: Bytes): AppHalfContent | null {
  const fields = decodeFields(encoded);
  if (!fields || (fields.length !== 2 && fields.length !== 4)) return null;
  const [appShare, encodedRules, encodedCall, body] = fields;
  if (appShare?.length !== APP_SHARE_LENGTH || !encodedRules) return null;

  const rules = decodeJSON(encodedRules);
  if (!isCallRules(rules)) return null;
  if (!encodedCall || !body) return { appShare, rules, call: null };

  const call = decodeProviderCall(encodedCall, body);
  return call ? { appShare, rules, call } : null;
}

function isCallRules(value: unknown): value is CallRules {
  if (!isObject(value)) return false;
  const { allowedModels, maximumOutputTokens, ...unknownRules } = value;
  if (Object.keys(unknownRules).length > 0) return false;
  const areModelsValid = allowedModels === undefined || isListOf(allowedModels, isText);
  const isLimitValid =
    maximumOutputTokens === undefined ||
    (Number.isSafeInteger(maximumOutputTokens) && Number(maximumOutputTokens) > 0);
  return areModelsValid && isLimitValid;
}
