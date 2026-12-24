import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { decodeText, decodeVersionedText, encodeAssociatedData } from '@fiducy/enclave-channel';
import {
  encodeText,
  encodeVersionedText,
  hashBytes,
  openSealedBytes
} from '@fiducy/enclave-channel';
import { sealToPublicKey } from '@fiducy/enclave-channel';
import type { OpenFailure } from '@fiducy/enclave-channel';

import { findAppKey } from './appKey.ts';
import { APP_SHARE_LENGTH } from './types.ts';
import type { AppKeyring, AppShareContext, AppUser } from './types.ts';
import type { OpenedAppShare } from './types.ts';

const HANDLE_PREFIX = 'fiducy_handle_';
const HANDLE_LABEL = 'fiducy handle';

export async function sealHandle(
  appPublicKey: Bytes,
  appShare: Bytes,
  context: AppShareContext
): Promise<string> {
  if (appShare.length !== APP_SHARE_LENGTH) {
    throw new Error(`App share must be ${APP_SHARE_LENGTH} bytes, got ${appShare.length}`);
  }
  const keyID = await hashBytes(appPublicKey);
  const associatedData = encodeAssociatedData(HANDLE_LABEL, keyID, listIDs(context));
  const sealed = await sealToPublicKey(appPublicKey, appShare, associatedData);
  return encodeVersionedText(HANDLE_PREFIX, [
    keyID,
    encodeText(context.recordID),
    sealed.encapsulatedKey,
    sealed.ciphertext
  ]);
}

export async function openHandle(
  keyring: AppKeyring,
  handle: string,
  user: AppUser
): Promise<Result<OpenedAppShare, OpenFailure>> {
  const decoded = decodeVersionedText(HANDLE_PREFIX, handle);
  if (!decoded.ok) return decoded;
  const [keyID, encodedRecordID, encapsulatedKey, ciphertext, ...extra] = decoded.value;
  if (!keyID || !encodedRecordID || !encapsulatedKey || !ciphertext || extra.length > 0) {
    return fail('malformed');
  }

  const appKey = findAppKey(keyring, keyID);
  if (!appKey) return fail('unknown_key');

  const recordID = decodeText(encodedRecordID);
  const associatedData = encodeAssociatedData(HANDLE_LABEL, keyID, listIDs({ ...user, recordID }));
  const sealed = { encapsulatedKey, ciphertext };
  const opened = await openSealedBytes(appKey.privateKey, sealed, associatedData);
  if (!opened.ok) return opened;
  if (opened.value.length !== APP_SHARE_LENGTH) return fail('malformed');
  return succeed({ recordID, appShare: opened.value });
}

function listIDs({ appID, userID, recordID }: AppShareContext): string[] {
  return [appID, userID, recordID];
}
