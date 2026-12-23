import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeAppHalfContent, encodeAppHalfContent } from './appHalfContent.ts';
import type { EnclaveKey } from './enclaveKey.ts';
import { areBytesEqual, encodeFields, encodeNumber, encodeText } from './encoding.ts';
import { openSealedBytes, sealToPublicKey } from './seal.ts';
import type { SealingKeyPair } from './seal.ts';
import { APP_SHARE_FORMAT_VERSION } from './types.ts';
import type { AppHalfContent, AppShareContext, OpenFailure } from './types.ts';
import { decodeVersionedBytes, encodeVersionedBytes } from './versioned.ts';

const APP_HALF_LABEL = 'fiducy app half';

// Runs on the app server. Everything is sealed together, so nobody between the app server and
// the enclave can read the prompt, or put another prompt beside this app share.
export async function sealAppHalf(
  enclaveKey: EnclaveKey,
  content: AppHalfContent,
  context: AppShareContext,
  requestId: string
): Promise<Bytes> {
  const secret = encodeAppHalfContent(content);
  const associatedData = appHalfAssociatedData(enclaveKey.id, context, requestId);
  const sealed = await sealToPublicKey(enclaveKey.publicKey, secret, associatedData);
  secret.fill(0);
  return encodeVersionedBytes([enclaveKey.id, sealed.encapsulatedKey, sealed.ciphertext]);
}

// Runs in the enclave. The context comes from the user's ticket, so opening the app half also
// proves that both halves are about the same app, user and record.
export async function openAppHalf(
  enclaveKeyPair: SealingKeyPair,
  appHalf: Bytes,
  context: AppShareContext,
  requestId: string
): Promise<Result<AppHalfContent, OpenFailure>> {
  const decoded = decodeVersionedBytes(appHalf);
  if (!decoded.ok) return decoded;
  const [keyId, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyId || !encapsulatedKey || !ciphertext || extra.length > 0) return fail('malformed');
  if (!areBytesEqual(keyId, enclaveKeyPair.id)) return fail('unknown_key');

  const associatedData = appHalfAssociatedData(keyId, context, requestId);
  const sealed = { encapsulatedKey, ciphertext };
  const opened = await openSealedBytes(enclaveKeyPair.privateKey, sealed, associatedData);
  if (!opened.ok) return opened;
  const content = decodeAppHalfContent(opened.value);
  opened.value.fill(0);
  return content ? succeed(content) : fail('malformed');
}

function appHalfAssociatedData(keyId: Bytes, context: AppShareContext, requestId: string): Bytes {
  return encodeFields([
    encodeText(APP_HALF_LABEL),
    encodeNumber(APP_SHARE_FORMAT_VERSION),
    keyId,
    encodeText(context.appId),
    encodeText(context.userId),
    encodeText(context.recordId),
    encodeText(requestId)
  ]);
}
