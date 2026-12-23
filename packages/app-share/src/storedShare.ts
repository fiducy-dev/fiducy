import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { findAppKey } from './appKey.ts';
import type { AppKeyring } from './appKey.ts';
import { decodeText, encodeFields, encodeNumber, encodeText } from './encoding.ts';
import { openHandle } from './handle.ts';
import { APP_SHARE_FORMAT_VERSION, APP_SHARE_LENGTH, NONCE_LENGTH } from './types.ts';
import type { AppShareContext, AppUser, OpenFailure, OpenedAppShare } from './types.ts';
import { decodeVersionedText, encodeVersionedText } from './versionedText.ts';

const STORED_SHARE_PREFIX = 'fiducy_stored_';
const STORED_SHARE_LABEL = 'fiducy stored app share';

export interface AcceptedHandle {
  recordId: string;
  // The only thing the app saves in its database.
  storedShare: string;
}

// Opens a new handle and locks the app share again under the storage key. The handle itself is
// sealed with a public key, which is fine for a trip but not for years in a database.
export async function acceptHandle(
  keyring: AppKeyring,
  handle: string,
  user: AppUser
): Promise<Result<AcceptedHandle, OpenFailure>> {
  const opened = await openHandle(keyring, handle, user);
  if (!opened.ok) return opened;
  return succeed(await storeAppShare(keyring, opened.value, user));
}

export async function openStoredShare(
  keyring: AppKeyring,
  storedShare: string,
  user: AppUser
): Promise<Result<OpenedAppShare, OpenFailure>> {
  const decoded = decodeVersionedText(STORED_SHARE_PREFIX, storedShare);
  if (!decoded.ok) return decoded;
  const [keyId, encodedRecordId, nonce, ciphertext, ...extra] = decoded.value;
  if (!keyId || !encodedRecordId || !nonce || !ciphertext || extra.length > 0) {
    return fail('malformed');
  }
  if (nonce.length !== NONCE_LENGTH) return fail('malformed');

  const appKey = findAppKey(keyring, keyId);
  if (!appKey) return fail('unknown_key');

  const recordId = decodeText(encodedRecordId);
  const additionalData = storedShareAssociatedData(keyId, { ...user, recordId });
  try {
    const algorithm = { name: 'AES-GCM', iv: nonce, additionalData };
    const appShare = await crypto.subtle.decrypt(algorithm, appKey.storageKey, ciphertext);
    if (appShare.byteLength !== APP_SHARE_LENGTH) return fail('malformed');
    return succeed({ recordId, appShare: new Uint8Array(appShare) });
  } catch {
    return fail('wrong_key_or_tampered');
  }
}

// Run over every row after changing the app secret. The previous secret can then be deleted.
export async function rotateStoredShare(
  keyring: AppKeyring,
  storedShare: string,
  user: AppUser
): Promise<Result<string, OpenFailure>> {
  const opened = await openStoredShare(keyring, storedShare, user);
  if (!opened.ok) return opened;
  return succeed((await storeAppShare(keyring, opened.value, user)).storedShare);
}

async function storeAppShare(
  { current }: AppKeyring,
  { recordId, appShare }: OpenedAppShare,
  user: AppUser
): Promise<AcceptedHandle> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const additionalData = storedShareAssociatedData(current.id, { ...user, recordId });
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData };
  const ciphertext = await crypto.subtle.encrypt(algorithm, current.storageKey, appShare);
  appShare.fill(0);
  const fields = [current.id, encodeText(recordId), nonce, new Uint8Array(ciphertext)];
  return { recordId, storedShare: encodeVersionedText(STORED_SHARE_PREFIX, fields) };
}

function storedShareAssociatedData(keyId: Bytes, context: AppShareContext): Bytes {
  return encodeFields([
    encodeText(STORED_SHARE_LABEL),
    encodeNumber(APP_SHARE_FORMAT_VERSION),
    keyId,
    encodeText(context.appId),
    encodeText(context.userId),
    encodeText(context.recordId)
  ]);
}
