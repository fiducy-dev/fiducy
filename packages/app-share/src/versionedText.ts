import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, decodeFields, encodeBase64URL } from './encoding.ts';
import { areBytesEqual, encodeFields, encodeNumber } from './encoding.ts';
import { APP_SHARE_FORMAT_VERSION } from './types.ts';

// Handles, stored shares and app halves all travel as text: a prefix that says what it is,
// then the version and the fields in base64url.
export function encodeVersionedText(prefix: string, fields: readonly Bytes[]): string {
  const version = encodeNumber(APP_SHARE_FORMAT_VERSION);
  return `${prefix}${encodeBase64URL(encodeFields([version, ...fields]))}`;
}

export function decodeVersionedText(
  prefix: string,
  text: string
): Result<Bytes[], 'malformed' | 'unsupported_version'> {
  if (!text.startsWith(prefix)) return fail('malformed');
  const bytes = decodeBase64URL(text.slice(prefix.length));
  const [version, ...fields] = (bytes && decodeFields(bytes)) ?? [];
  if (!version) return fail('malformed');
  if (!areBytesEqual(version, encodeNumber(APP_SHARE_FORMAT_VERSION))) {
    return fail('unsupported_version');
  }
  return succeed(fields);
}
