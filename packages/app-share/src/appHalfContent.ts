import type { Bytes } from '@fiducy/core';

import { decodeFields, decodeText, encodeFields, encodeText } from './encoding.ts';
import { APP_SHARE_LENGTH } from './types.ts';
import type { AppHalfContent, CallRules, ProviderCall } from './types.ts';

// A path on the provider's own host. "//evil.com" is refused, because URL parsers read it as a
// host name, and the enclave would send the API key there.
const TARGET_PATTERN = /^\/(?![/\\])/;

// What gets sealed: the app share, then the rules, then the call if the app server makes one.
export function encodeAppHalfContent({ appShare, rules, call }: AppHalfContent): Bytes {
  if (appShare.length !== APP_SHARE_LENGTH) {
    throw new Error(`App share must be ${APP_SHARE_LENGTH} bytes, got ${appShare.length}`);
  }
  if (!isCallRules(rules)) throw new Error('The call rules are not valid');
  const fields = [appShare, encodeJSON(rules)];
  if (call) {
    const { method, target, headers, body } = call;
    fields.push(encodeJSON({ method, target, headers }), body);
  }
  return encodeFields(fields);
}

// The app server wrote this, and it may be hacked, so the enclave checks every part.
export function decodeAppHalfContent(encoded: Bytes): AppHalfContent | null {
  const fields = decodeFields(encoded);
  if (!fields || (fields.length !== 2 && fields.length !== 4)) return null;
  const [appShare, encodedRules, encodedCall, body] = fields;
  if (appShare?.length !== APP_SHARE_LENGTH || !encodedRules) return null;

  const rules = decodeJSON(encodedRules);
  if (!isCallRules(rules)) return null;
  if (!encodedCall || !body) return { appShare, rules, call: null };

  const call = decodeJSON(encodedCall);
  if (!isCallWithoutBody(call)) return null;
  const { method, target, headers } = call;
  return { appShare, rules, call: { method, target, headers, body } };
}

// Unknown rules are refused, so a misspelled limit fails loudly instead of being ignored.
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

function isCallWithoutBody(value: unknown): value is Omit<ProviderCall, 'body'> {
  if (!isObject(value)) return false;
  const { method, target, headers } = value;
  return (
    isText(method) && isText(target) && TARGET_PATTERN.test(target) && isListOf(headers, isHeader)
  );
}

function isHeader(value: unknown): value is [string, string] {
  return isListOf(value, isText) && value.length === 2;
}

function isListOf<Item>(value: unknown, isItem: (item: unknown) => item is Item): value is Item[] {
  return Array.isArray(value) && value.every(isItem);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function encodeJSON(value: unknown): Bytes {
  return encodeText(JSON.stringify(value));
}

function decodeJSON(bytes: Bytes): unknown {
  try {
    return JSON.parse(decodeText(bytes));
  } catch {
    return null;
  }
}
