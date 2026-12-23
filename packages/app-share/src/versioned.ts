import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, decodeFields, encodeBase64URL } from './encoding.ts';
import { areBytesEqual, encodeFields, encodeNumber } from './encoding.ts';
import { APP_SHARE_FORMAT_VERSION } from './types.ts';

type DecodeFailure = 'malformed' | 'unsupported_version';

export function encodeVersionedBytes(fields: readonly Bytes[]): Bytes {
  return encodeFields([encodeNumber(APP_SHARE_FORMAT_VERSION), ...fields]);
}

export function decodeVersionedBytes(bytes: Bytes): Result<Bytes[], DecodeFailure> {
  const [version, ...fields] = decodeFields(bytes) ?? [];
  if (!version) return fail('malformed');
  if (!areBytesEqual(version, encodeNumber(APP_SHARE_FORMAT_VERSION))) {
    return fail('unsupported_version');
  }
  return succeed(fields);
}

// Handles and stored shares are text: a prefix that says which one it is, then base64url.
export function encodeVersionedText(prefix: string, fields: readonly Bytes[]): string {
  return `${prefix}${encodeBase64URL(encodeVersionedBytes(fields))}`;
}

export function decodeVersionedText(prefix: string, text: string): Result<Bytes[], DecodeFailure> {
  const bytes = text.startsWith(prefix) ? decodeBase64URL(text.slice(prefix.length)) : null;
  return bytes ? decodeVersionedBytes(bytes) : fail('malformed');
}
