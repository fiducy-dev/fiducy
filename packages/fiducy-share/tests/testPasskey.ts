import type { Bytes } from '@fiducy/core';

import { encodeBase64URL, encodeText, generateRandomBytes, hashBytes } from '../src/encoding.ts';
import type { PasskeyAssertion, StoredPasskey } from '../src/types.ts';

export const WINDOW_ORIGIN = 'https://vault.fiducy.test';
const USER_PRESENT_AND_VERIFIED = 0x05;

type Algorithm = 'ES256' | 'RS256';

export interface AssertionChanges {
  type?: string;
  origin?: string;
  crossOrigin?: boolean;
  relyingPartyID?: string;
  flags?: number;
}

export async function createTestPasskey(algorithm: Algorithm = 'ES256') {
  const keyPair = await generateKeyPair(algorithm);
  const publicKey = await crypto.subtle.exportKey('spki', keyPair.publicKey);
  const credentialID = encodeBase64URL(generateRandomBytes(16));
  const passkey: StoredPasskey = {
    credentialID,
    userHandle: encodeBase64URL(generateRandomBytes(32)),
    publicKey: encodeBase64URL(new Uint8Array(publicKey)),
    publicKeyAlgorithm: algorithm === 'ES256' ? -7 : -257
  };

  async function sign(
    challenge: string,
    changes: AssertionChanges = {}
  ): Promise<PasskeyAssertion> {
    const clientData = encodeText(
      JSON.stringify({
        type: changes.type ?? 'webauthn.get',
        challenge,
        origin: changes.origin ?? WINDOW_ORIGIN,
        crossOrigin: changes.crossOrigin ?? false
      })
    );
    const relyingPartyID = changes.relyingPartyID ?? new URL(WINDOW_ORIGIN).hostname;
    const authenticatorData = new Uint8Array([
      ...(await hashBytes(encodeText(relyingPartyID))),
      changes.flags ?? USER_PRESENT_AND_VERIFIED,
      ...[0, 0, 0, 0]
    ]);
    const signedBytes = new Uint8Array([...authenticatorData, ...(await hashBytes(clientData))]);
    const parameters =
      algorithm === 'ES256' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5';
    const signed = await crypto.subtle.sign(parameters, keyPair.privateKey, signedBytes);
    const signature = new Uint8Array(signed);
    return {
      credentialID,
      clientDataJSON: encodeBase64URL(clientData),
      authenticatorData: encodeBase64URL(authenticatorData),
      signature: encodeBase64URL(algorithm === 'ES256' ? encodeDER(signature) : signature)
    };
  }

  return { passkey, sign };
}

async function generateKeyPair(algorithm: Algorithm): Promise<CryptoKeyPair> {
  if (algorithm === 'ES256') {
    const parameters = { name: 'ECDSA', namedCurve: 'P-256' };
    return crypto.subtle.generateKey(parameters, true, ['sign', 'verify']);
  }
  const parameters = {
    name: 'RSASSA-PKCS1-v1_5',
    hash: 'SHA-256',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1])
  };
  return crypto.subtle.generateKey(parameters, true, ['sign', 'verify']);
}

function encodeDER(rawSignature: Bytes): Bytes {
  const numbers = [rawSignature.slice(0, 32), rawSignature.slice(32)].flatMap((number) => {
    const firstDigit = number.findIndex((byte) => byte !== 0);
    const digits = [...number.slice(firstDigit)];
    if ((digits[0] ?? 0) >= 0x80) digits.unshift(0);
    return [0x02, digits.length, ...digits];
  });
  return new Uint8Array([0x30, numbers.length, ...numbers]);
}
