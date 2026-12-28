import { fail } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { areBytesEqual } from './encoding.ts';
import { openSealedBytes, sealToPublicKey } from './seal.ts';
import type { EnclaveKey, OpenFailure, SealedMessageBinding, SealingKeyPair } from './types.ts';
import { decodeVersionedBytes, encodeAssociatedData, encodeVersionedBytes } from './versioned.ts';

export async function sealMessage(
  recipient: EnclaveKey,
  secret: Bytes,
  { label, ids }: SealedMessageBinding
): Promise<Bytes> {
  const associatedData = encodeAssociatedData(label, recipient.id, ids);
  const sealed = await sealToPublicKey(recipient.publicKey, secret, associatedData);
  secret.fill(0);
  return encodeVersionedBytes([recipient.id, sealed.encapsulatedKey, sealed.ciphertext]);
}

export async function openMessage(
  recipient: SealingKeyPair,
  message: Bytes,
  { label, ids }: SealedMessageBinding
): Promise<Result<Bytes, OpenFailure>> {
  const decoded = decodeVersionedBytes(message);
  if (!decoded.ok) return decoded;
  const [keyID, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyID || !encapsulatedKey || !ciphertext || extra.length > 0) return fail('malformed');
  if (!areBytesEqual(keyID, recipient.id)) return fail('unknown_key');
  const associatedData = encodeAssociatedData(label, keyID, ids);
  return openSealedBytes(recipient.privateKey, { encapsulatedKey, ciphertext }, associatedData);
}

export function isSealedTo(recipient: EnclaveKey, message: Bytes): boolean {
  const decoded = decodeVersionedBytes(message);
  const keyID = decoded.ok ? decoded.value[0] : undefined;
  return keyID !== undefined && areBytesEqual(keyID, recipient.id);
}
