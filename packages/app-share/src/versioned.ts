import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, decodeFields, encodeBase64URL } from './encoding.ts';
import { areBytesEqual, encodeFields, encodeNumber, encodeText } from './encoding.ts';
import { APP_SHARE_FORMAT_VERSION } from './types.ts';
import type { AppShareContext } from './types.ts';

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

// What every locked item is tied to. The label keeps one kind of item from being opened as another.
export function encodeAssociatedData(
  label: string,
  keyId: Bytes,
  { appId, userId, recordId }: AppShareContext,
  requestId = ''
): Bytes {
  const ids = [appId, userId, recordId, requestId].map(encodeText);
  return encodeFields([encodeText(label), encodeNumber(APP_SHARE_FORMAT_VERSION), keyId, ...ids]);
}
