import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';

import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { hashBytes } from './encoding.ts';
import { createHybridKeyExchange } from './hybridKeyExchange.ts';
import type { SealedBytes, SealingKeyPair } from './types.ts';

export const KEY_PAIR_SEED_LENGTH = 32;

const hybridKeyExchange = createHybridKeyExchange();
const cipherSuite = new CipherSuite({
  kem: hybridKeyExchange,
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm()
});

export async function createKeyPairFromSeed(seed: Bytes): Promise<SealingKeyPair> {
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
