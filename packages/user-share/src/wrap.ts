import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { NONCE_LENGTH, PRF_OUTPUT_LENGTH, USER_SHARE_FORMAT_VERSION } from './types.ts';
import { USER_SHARE_LENGTH, WRAPPING_KEY_LENGTH } from './types.ts';
import type { PrfKey, UnwrapFailure, UserShareContext, WrappedSecret } from './types.ts';
import type { WrappedUserShare, WrappedWrappingKey } from './types.ts';

const AUTHENTICATION_TAG_LENGTH = 16;

const PRF_KEY_LABEL = 'fiducy prf key v1';
const WRAPPING_KEY_LABEL = 'fiducy wrapped wrapping key';
const USER_SHARE_LABEL = 'fiducy wrapped user share';

const textEncoder = new TextEncoder();

export function generateWrappingKey(): Bytes {
  return crypto.getRandomValues(new Uint8Array(WRAPPING_KEY_LENGTH));
}

export async function derivePrfKey(prfOutput: Bytes, credentialID: Bytes): Promise<PrfKey> {
  requireLength('PRF output', prfOutput, PRF_OUTPUT_LENGTH);
  if (credentialID.length === 0) {
    throw new Error('Credential ID is empty');
  }

  const prfMaterial = await crypto.subtle.importKey('raw', prfOutput, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: encodeFields([encodeText(PRF_KEY_LABEL), credentialID])
    },
    prfMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { credentialID, key };
}

export async function wrapWrappingKey(
  prfKey: PrfKey,
  wrappingKey: Bytes
): Promise<WrappedWrappingKey> {
  requireLength('Wrapping key', wrappingKey, WRAPPING_KEY_LENGTH);
  const associatedData = wrappingKeyAssociatedData(USER_SHARE_FORMAT_VERSION, prfKey.credentialID);
  const wrapped = await lockSecret(prfKey.key, wrappingKey, associatedData);
  return { credentialID: prfKey.credentialID, wrapped };
}

export async function unwrapWrappingKey(
  prfKey: PrfKey,
  wrappedWrappingKey: WrappedWrappingKey
): Promise<Result<Bytes, UnwrapFailure>> {
  const { credentialID, wrapped } = wrappedWrappingKey;
  const associatedData = wrappingKeyAssociatedData(wrapped.version, credentialID);
  return unlockSecret(prfKey.key, wrapped, WRAPPING_KEY_LENGTH, associatedData);
}

export async function wrapUserShare(
  wrappingKey: Bytes,
  userShare: Bytes,
  context: UserShareContext
): Promise<WrappedUserShare> {
  requireLength('User share', userShare, USER_SHARE_LENGTH);
  const key = await importWrappingKey(wrappingKey);
  const associatedData = userShareAssociatedData(USER_SHARE_FORMAT_VERSION, context);
  const wrapped = await lockSecret(key, userShare, associatedData);
  return { context: { ...context }, wrapped };
}

export async function unwrapUserShare(
  wrappingKey: Bytes,
  wrappedUserShare: WrappedUserShare
): Promise<Result<Bytes, UnwrapFailure>> {
  const { context, wrapped } = wrappedUserShare;
  const key = await importWrappingKey(wrappingKey);
  const associatedData = userShareAssociatedData(wrapped.version, context);
  return unlockSecret(key, wrapped, USER_SHARE_LENGTH, associatedData);
}

async function importWrappingKey(wrappingKey: Bytes): Promise<CryptoKey> {
  requireLength('Wrapping key', wrappingKey, WRAPPING_KEY_LENGTH);
  return crypto.subtle.importKey('raw', wrappingKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function lockSecret(
  key: CryptoKey,
  secret: Bytes,
  associatedData: Bytes
): Promise<WrappedSecret> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: associatedData },
    key,
    secret
  );
  return { version: USER_SHARE_FORMAT_VERSION, nonce, ciphertext: new Uint8Array(ciphertext) };
}

async function unlockSecret(
  key: CryptoKey,
  wrapped: WrappedSecret,
  secretLength: number,
  associatedData: Bytes
): Promise<Result<Bytes, UnwrapFailure>> {
  if (wrapped.version !== USER_SHARE_FORMAT_VERSION) {
    return fail('unsupported_version');
  }
  if (
    wrapped.nonce.length !== NONCE_LENGTH ||
    wrapped.ciphertext.length !== secretLength + AUTHENTICATION_TAG_LENGTH
  ) {
    return fail('invalid_length');
  }

  try {
    const secret = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: wrapped.nonce, additionalData: associatedData },
      key,
      wrapped.ciphertext
    );
    return succeed(new Uint8Array(secret));
  } catch {
    return fail('wrong_key_or_tampered');
  }
}

function wrappingKeyAssociatedData(version: number, credentialID: Bytes): Bytes {
  return encodeFields([encodeText(WRAPPING_KEY_LABEL), encodeNumber(version), credentialID]);
}

function userShareAssociatedData(version: number, context: UserShareContext): Bytes {
  return encodeFields([
    encodeText(USER_SHARE_LABEL),
    encodeNumber(version),
    encodeText(context.appID),
    encodeText(context.userID),
    encodeText(context.recordID)
  ]);
}

function encodeFields(fields: readonly Bytes[]): Bytes {
  const totalLength = fields.reduce((sum, field) => sum + 4 + field.length, 0);
  const encoded = new Uint8Array(totalLength);
  const view = new DataView(encoded.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length);
    encoded.set(field, offset + 4);
    offset += 4 + field.length;
  }
  return encoded;
}

function encodeNumber(value: number): Bytes {
  const encoded = new Uint8Array(4);
  new DataView(encoded.buffer).setUint32(0, value);
  return encoded;
}

function encodeText(text: string): Bytes {
  return textEncoder.encode(text);
}

function requireLength(name: string, bytes: Bytes, length: number): void {
  if (bytes.length !== length) {
    throw new Error(`${name} must be ${length} bytes, got ${bytes.length}`);
  }
}
