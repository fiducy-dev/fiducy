import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { areBytesEqual, decodeBase64URL, encodeText, hashBytes } from './encoding.ts';
import type { StoredPasskey } from './types.ts';

const ES256_ALGORITHM = -7;
const RS256_ALGORITHM = -257;
const P256_NUMBER_LENGTH = 32;
const DER_SEQUENCE = 0x30;
const DER_INTEGER = 0x02;

const RELYING_PARTY_HASH_LENGTH = 32;
const USER_PRESENT_FLAG = 0x01;
const USER_VERIFIED_FLAG = 0x04;

// What the browser returns from navigator.credentials.get(), in base64url.
export interface PasskeyAssertion {
  credentialId: string;
  clientDataJson: string;
  authenticatorData: string;
  signature: string;
}

export type AssertionFailure =
  | 'malformed_assertion'
  | 'wrong_origin'
  | 'user_not_verified'
  | 'invalid_signature';

// Reads the challenge the passkey signed. The caller checks that it is one it gave out.
export function readChallenge(assertion: PasskeyAssertion): string | null {
  return readClientData(assertion)?.challenge ?? null;
}

// The checks from the WebAuthn standard that matter here. The signature counter is left out,
// because synced passkeys always report zero.
export async function verifyAssertion(
  assertion: PasskeyAssertion,
  passkey: StoredPasskey,
  windowOrigin: string
): Promise<Result<null, AssertionFailure>> {
  const clientData = readClientData(assertion);
  if (clientData?.type !== 'webauthn.get') return fail('malformed_assertion');
  if (clientData.origin !== windowOrigin || clientData.crossOrigin === true) {
    return fail('wrong_origin');
  }

  const authenticatorData = decodeBase64URL(assertion.authenticatorData);
  const flags = authenticatorData[RELYING_PARTY_HASH_LENGTH];
  if (flags === undefined) return fail('malformed_assertion');
  const relyingPartyHash = await hashBytes(encodeText(new URL(windowOrigin).hostname));
  if (!areBytesEqual(authenticatorData.slice(0, RELYING_PARTY_HASH_LENGTH), relyingPartyHash)) {
    return fail('wrong_origin');
  }
  if (!(flags & USER_PRESENT_FLAG) || !(flags & USER_VERIFIED_FLAG)) {
    return fail('user_not_verified');
  }

  const clientDataHash = await hashBytes(decodeBase64URL(assertion.clientDataJson));
  const signedBytes = new Uint8Array([...authenticatorData, ...clientDataHash]);
  const isValid = await verifySignature(passkey, decodeBase64URL(assertion.signature), signedBytes);
  return isValid ? succeed(null) : fail('invalid_signature');
}

interface ClientData {
  type?: unknown;
  challenge?: string;
  origin?: unknown;
  crossOrigin?: unknown;
}

function readClientData({ clientDataJson }: PasskeyAssertion): ClientData | null {
  try {
    const clientData = JSON.parse(new TextDecoder().decode(decodeBase64URL(clientDataJson)));
    return typeof clientData?.challenge === 'string' ? clientData : null;
  } catch {
    return null;
  }
}

// The algorithm comes from the stored passkey, never from the request.
async function verifySignature(
  { publicKey, publicKeyAlgorithm }: StoredPasskey,
  signature: Bytes,
  signedBytes: Bytes
): Promise<boolean> {
  const keyBytes = decodeBase64URL(publicKey);
  if (publicKeyAlgorithm === ES256_ALGORITHM) {
    const rawSignature = readECDSASignature(signature);
    if (!rawSignature) return false;
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
    const key = await crypto.subtle.importKey('spki', keyBytes, algorithm, false, ['verify']);
    const parameters = { name: 'ECDSA', hash: 'SHA-256' };
    return crypto.subtle.verify(parameters, key, rawSignature, signedBytes);
  }
  if (publicKeyAlgorithm === RS256_ALGORITHM) {
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('spki', keyBytes, algorithm, false, ['verify']);
    return crypto.subtle.verify(algorithm, key, signature, signedBytes);
  }
  return false;
}

// Passkeys send an ECDSA signature as DER: a list of two numbers, each with its length. Web Crypto
// wants the two numbers side by side, 32 bytes each.
function readECDSASignature(signature: Bytes): Bytes | null {
  if (signature[0] !== DER_SEQUENCE || signature[1] !== signature.length - 2) return null;
  const first = readDERNumber(signature, 2);
  const second = first && readDERNumber(signature, first.end);
  if (!first || !second || second.end !== signature.length) return null;

  const rawSignature = new Uint8Array(P256_NUMBER_LENGTH * 2);
  rawSignature.set(first.digits, P256_NUMBER_LENGTH - first.digits.length);
  rawSignature.set(second.digits, P256_NUMBER_LENGTH * 2 - second.digits.length);
  return rawSignature;
}

function readDERNumber(bytes: Bytes, offset: number): { digits: Bytes; end: number } | null {
  const length = bytes[offset + 1];
  if (bytes[offset] !== DER_INTEGER || !length) return null;
  const end = offset + 2 + length;
  // DER puts a zero in front of numbers that start with a high bit.
  const start = bytes[offset + 2] === 0 ? offset + 3 : offset + 2;
  if (end > bytes.length || end - start > P256_NUMBER_LENGTH) return null;
  return { digits: bytes.slice(start, end), end };
}
