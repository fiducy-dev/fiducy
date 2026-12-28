import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import { decodeText, decodeVersionedText, encodeAssociatedData } from '@fiducy/enclave-channel';
import { encodeText, encodeVersionedText } from '@fiducy/enclave-channel';
import type { OpenFailure } from '@fiducy/enclave-channel';

import { findAppKey } from './appKey.ts';
import { openHandle } from './handle.ts';
import { APP_SHARE_LENGTH, NONCE_LENGTH } from './types.ts';
import type { AcceptedHandle, AppKeyring, AppUser } from './types.ts';
import type { OpenedAppShare } from './types.ts';

const STORED_SHARE_PREFIX = 'fiducy_stored_';
const STORED_SHARE_LABEL = 'fiducy stored app share';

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
  const [keyID, encodedRecordID, nonce, ciphertext, ...extra] = decoded.value;
  if (!keyID || !encodedRecordID || !nonce || !ciphertext || extra.length > 0) {
    return fail('malformed');
  }
  if (nonce.length !== NONCE_LENGTH) return fail('malformed');

  const appKey = findAppKey(keyring, keyID);
  if (!appKey) return fail('unknown_key');

  const recordID = decodeText(encodedRecordID);
  const additionalData = encodeAssociatedData(STORED_SHARE_LABEL, keyID, [
    user.appID,
    user.userID,
    recordID
  ]);
  try {
    const algorithm = { name: 'AES-GCM', iv: nonce, additionalData };
    const appShare = await crypto.subtle.decrypt(algorithm, appKey.storageKey, ciphertext);
    if (appShare.byteLength !== APP_SHARE_LENGTH) return fail('malformed');
    return succeed({ recordID, appShare: new Uint8Array(appShare) });
  } catch {
    return fail('wrong_key_or_tampered');
  }
}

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
  { recordID, appShare }: OpenedAppShare,
  user: AppUser
): Promise<AcceptedHandle> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const additionalData = encodeAssociatedData(STORED_SHARE_LABEL, current.id, [
    user.appID,
    user.userID,
    recordID
  ]);
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData };
  const ciphertext = await crypto.subtle.encrypt(algorithm, current.storageKey, appShare);
  appShare.fill(0);
  const fields = [current.id, encodeText(recordID), nonce, new Uint8Array(ciphertext)];
  return { recordID, storedShare: encodeVersionedText(STORED_SHARE_PREFIX, fields) };
}
