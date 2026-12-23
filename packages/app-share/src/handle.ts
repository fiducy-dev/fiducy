import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { findAppKey } from './appKey.ts';
import type { AppKeyring } from './appKey.ts';
import { decodeText, encodeFields, encodeNumber, encodeText, hashBytes } from './encoding.ts';
import { openSealedBytes, sealToPublicKey } from './seal.ts';
import { APP_SHARE_FORMAT_VERSION, APP_SHARE_LENGTH } from './types.ts';
import type { AppShareContext, AppUser, OpenFailure, OpenedAppShare } from './types.ts';
import { decodeVersionedText, encodeVersionedText } from './versionedText.ts';

const HANDLE_PREFIX = 'fiducy_handle_';
const HANDLE_LABEL = 'fiducy handle';

// Runs in the enclave when a key is added. The handle passes through the user's browser,
// which can't open it.
export async function sealHandle(
  appPublicKey: Bytes,
  appShare: Bytes,
  context: AppShareContext
): Promise<string> {
  if (appShare.length !== APP_SHARE_LENGTH) {
    throw new Error(`App share must be ${APP_SHARE_LENGTH} bytes, got ${appShare.length}`);
  }
  const keyId = await hashBytes(appPublicKey);
  const associatedData = handleAssociatedData(keyId, context);
  const sealed = await sealToPublicKey(appPublicKey, appShare, associatedData);
  return encodeVersionedText(HANDLE_PREFIX, [
    keyId,
    encodeText(context.recordId),
    sealed.encapsulatedKey,
    sealed.ciphertext
  ]);
}

// Runs on the app server. The user must come from the app's own session, never from the request
// body: a handle made for one user won't open for another.
export async function openHandle(
  keyring: AppKeyring,
  handle: string,
  user: AppUser
): Promise<Result<OpenedAppShare, OpenFailure>> {
  const decoded = decodeVersionedText(HANDLE_PREFIX, handle);
  if (!decoded.ok) return decoded;
  const [keyId, encodedRecordId, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyId || !encodedRecordId || !encapsulatedKey || !ciphertext || extra.length > 0) {
    return fail('malformed');
  }

  const appKey = findAppKey(keyring, keyId);
  if (!appKey) return fail('unknown_key');

  const recordId = decodeText(encodedRecordId);
  const associatedData = handleAssociatedData(keyId, { ...user, recordId });
  const sealed = { encapsulatedKey, ciphertext };
  const opened = await openSealedBytes(appKey.privateKey, sealed, associatedData);
  if (!opened.ok) return opened;
  if (opened.value.length !== APP_SHARE_LENGTH) return fail('malformed');
  return succeed({ recordId, appShare: opened.value });
}

function handleAssociatedData(keyId: Bytes, context: AppShareContext): Bytes {
  return encodeFields([
    encodeText(HANDLE_LABEL),
    encodeNumber(APP_SHARE_FORMAT_VERSION),
    keyId,
    encodeText(context.appId),
    encodeText(context.userId),
    encodeText(context.recordId)
  ]);
}
