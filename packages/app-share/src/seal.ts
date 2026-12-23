import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { XWing } from '@hpke/hybridkem-x-wing';

import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { hashBytes } from './encoding.ts';

export const KEY_PAIR_SEED_LENGTH = 32;

// HPKE (RFC 9180): lock bytes to a public key so only the private key's holder can open them.
// X-Wing is the hybrid key exchange: X25519 and ML-KEM-768 together, safe while either one holds.
const hybridKeyExchange = new XWing();
const cipherSuite = new CipherSuite({
  kem: hybridKeyExchange,
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm()
});

export interface SealingKeyPair {
  // SHA-256 of the public key.
  id: Bytes;
  publicKey: Bytes;
  privateKey: CryptoKey;
}

export interface SealedBytes {
  encapsulatedKey: Bytes;
  ciphertext: Bytes;
}

export async function createKeyPairFromSeed(seed: Bytes): Promise<SealingKeyPair> {
  // The library keeps the array it's given, so hand it a copy the caller can't wipe.
  const pair = await hybridKeyExchange.generateKeyPairDerand(seed.slice());
  const publicKey = new Uint8Array(await hybridKeyExchange.serializePublicKey(pair.publicKey));
  return { id: await hashBytes(publicKey), publicKey, privateKey: pair.privateKey };
}

export async function sealToPublicKey(
  publicKey: Bytes,
  secret: Bytes,
  associatedData: Bytes
): Promise<SealedBytes> {
  const recipientPublicKey = await hybridKeyExchange.deserializePublicKey(publicKey);
  const sealed = await cipherSuite.seal({ recipientPublicKey }, secret, associatedData);
  return { encapsulatedKey: new Uint8Array(sealed.enc), ciphertext: new Uint8Array(sealed.ct) };
}

export async function openSealedBytes(
  privateKey: CryptoKey,
  { encapsulatedKey, ciphertext }: SealedBytes,
  associatedData: Bytes
): Promise<Result<Bytes, 'wrong_key_or_tampered'>> {
  try {
    const recipient = { recipientKey: privateKey, enc: encapsulatedKey };
    const secret = await cipherSuite.open(recipient, ciphertext, associatedData);
    return succeed(new Uint8Array(secret));
  } catch {
    return fail('wrong_key_or_tampered');
  }
}
