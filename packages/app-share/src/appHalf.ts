import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeAppHalfContent, encodeAppHalfContent } from './appHalfContent.ts';
import { areBytesEqual } from './encoding.ts';
import { openSealedBytes, sealToPublicKey } from './seal.ts';
import type { AppHalfContent, AppShareContext, EnclaveKey, OpenFailure } from './types.ts';
import type { SealingKeyPair } from './types.ts';
import { decodeVersionedBytes, encodeAssociatedData, encodeVersionedBytes } from './versioned.ts';

const APP_HALF_LABEL = 'fiducy app half';

export async function sealAppHalf(
  enclaveKey: EnclaveKey,
  content: AppHalfContent,
  context: AppShareContext,
  requestID: string
): Promise<Bytes> {
  const secret = encodeAppHalfContent(content);
  const associatedData = encodeAssociatedData(APP_HALF_LABEL, enclaveKey.id, context, requestID);
  const sealed = await sealToPublicKey(enclaveKey.publicKey, secret, associatedData);
  secret.fill(0);
  return encodeVersionedBytes([enclaveKey.id, sealed.encapsulatedKey, sealed.ciphertext]);
}

export async function openAppHalf(
  enclaveKeyPair: SealingKeyPair,
  appHalf: Bytes,
  context: AppShareContext,
  requestID: string
): Promise<Result<AppHalfContent, OpenFailure>> {
  const decoded = decodeVersionedBytes(appHalf);
  if (!decoded.ok) return decoded;
  const [keyID, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyID || !encapsulatedKey || !ciphertext || extra.length > 0) return fail('malformed');
  if (!areBytesEqual(keyID, enclaveKeyPair.id)) return fail('unknown_key');

  const associatedData = encodeAssociatedData(APP_HALF_LABEL, keyID, context, requestID);
  const sealed = { encapsulatedKey, ciphertext };
  const opened = await openSealedBytes(enclaveKeyPair.privateKey, sealed, associatedData);
  if (!opened.ok) return opened;
  const content = decodeAppHalfContent(opened.value);
  opened.value.fill(0);
  return content ? succeed(content) : fail('malformed');
}
