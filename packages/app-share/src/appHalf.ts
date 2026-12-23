import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import type { EnclaveKey } from './enclaveKey.ts';
import { areBytesEqual, encodeFields, encodeNumber, encodeText, hashBytes } from './encoding.ts';
import { openSealedBytes, sealToPublicKey } from './seal.ts';
import type { SealingKeyPair } from './seal.ts';
import { APP_SHARE_FORMAT_VERSION, APP_SHARE_LENGTH } from './types.ts';
import type { AppShareContext, OpenFailure, ProviderCall } from './types.ts';
import { decodeVersionedText, encodeVersionedText } from './versionedText.ts';

const APP_HALF_PREFIX = 'fiducy_app_half_';
const APP_HALF_LABEL = 'fiducy app half';

// Runs on the app server. Seals the app share to the enclave for one call only: with another
// request ID, user, record, path or prompt, it doesn't open.
export async function sealAppHalf(
  enclaveKey: EnclaveKey,
  appShare: Bytes,
  context: AppShareContext,
  call: ProviderCall
): Promise<string> {
  const associatedData = await appHalfAssociatedData(enclaveKey.id, context, call);
  const sealed = await sealToPublicKey(enclaveKey.publicKey, appShare, associatedData);
  const fields = [enclaveKey.id, sealed.encapsulatedKey, sealed.ciphertext];
  return encodeVersionedText(APP_HALF_PREFIX, fields);
}

// Runs in the enclave. The context comes from the user's ticket, so opening the app half also
// proves that both halves are about the same app, user and record.
export async function openAppHalf(
  enclaveKeyPair: SealingKeyPair,
  appHalf: string,
  context: AppShareContext,
  call: ProviderCall
): Promise<Result<Bytes, OpenFailure>> {
  const decoded = decodeVersionedText(APP_HALF_PREFIX, appHalf);
  if (!decoded.ok) return decoded;
  const [keyId, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyId || !encapsulatedKey || !ciphertext || extra.length > 0) return fail('malformed');
  if (!areBytesEqual(keyId, enclaveKeyPair.id)) return fail('unknown_key');

  const associatedData = await appHalfAssociatedData(keyId, context, call);
  const sealed = { encapsulatedKey, ciphertext };
  const opened = await openSealedBytes(enclaveKeyPair.privateKey, sealed, associatedData);
  if (!opened.ok) return opened;
  if (opened.value.length !== APP_SHARE_LENGTH) return fail('malformed');
  return succeed(opened.value);
}

async function appHalfAssociatedData(
  keyId: Bytes,
  context: AppShareContext,
  call: ProviderCall
): Promise<Bytes> {
  return encodeFields([
    encodeText(APP_HALF_LABEL),
    encodeNumber(APP_SHARE_FORMAT_VERSION),
    keyId,
    encodeText(context.appId),
    encodeText(context.userId),
    encodeText(context.recordId),
    encodeText(call.requestId),
    encodeText(call.method),
    encodeText(call.target),
    await hashBytes(call.body)
  ]);
}
