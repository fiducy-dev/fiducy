import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { areBytesEqual, decodeBase64URL, decodeFields, encodeBase64URL } from './encoding.ts';
import { encodeFields, encodeNumber, encodeText } from './encoding.ts';
import { APP_SHARE_FORMAT_VERSION } from './types.ts';
import type { AppShareContext, DecodeFailure } from './types.ts';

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

export function encodeVersionedText(prefix: string, fields: readonly Bytes[]): string {
  return `${prefix}${encodeBase64URL(encodeVersionedBytes(fields))}`;
}

export function decodeVersionedText(prefix: string, text: string): Result<Bytes[], DecodeFailure> {
  const bytes = text.startsWith(prefix) ? decodeBase64URL(text.slice(prefix.length)) : null;
  return bytes ? decodeVersionedBytes(bytes) : fail('malformed');
}

export function encodeAssociatedData(
  label: string,
  keyID: Bytes,
  { appID, userID, recordID }: AppShareContext,
  requestID = ''
): Bytes {
  const ids = [appID, userID, recordID, requestID].map(encodeText);
  return encodeFields([encodeText(label), encodeNumber(APP_SHARE_FORMAT_VERSION), keyID, ...ids]);
}
