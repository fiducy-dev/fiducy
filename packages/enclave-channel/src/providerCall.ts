import type { Bytes } from '@fiducy/core';

import { decodeJSON, encodeJSON } from './encoding.ts';
import type { ProviderCall } from './types.ts';

const TARGET_PATTERN = /^\/(?![/\\])/;

export function encodeProviderCall({ method, target, headers, body }: ProviderCall): Bytes[] {
  return [encodeJSON({ method, target, headers }), body];
}

export function decodeProviderCall(encodedCall: Bytes, body: Bytes): ProviderCall | null {
  const call = decodeJSON(encodedCall);
  if (!isCallWithoutBody(call)) return null;
  const { method, target, headers } = call;
  return { method, target, headers, body };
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

export function isListOf<Item>(
  value: unknown,
  isItem: (item: unknown) => item is Item
): value is Item[] {
  return Array.isArray(value) && value.every(isItem);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isText(value: unknown): value is string {
  return typeof value === 'string';
}
