import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL, encodeText, encodeTextFields } from './encoding.ts';
import { generateRandomBytes } from './encoding.ts';
import { combineShares, computeUserShare } from './split.ts';
import { RECORD_FORMAT_VERSION, SHARE_LENGTH } from './types.ts';
import type { NewRecord, OpenRecordFailure, OpenedRecord, RecordContext } from './types.ts';
import type { SealedRecord, ShareWrapper, UnwrapShareFailure } from './types.ts';

const RECORD_LABEL = 'fiducy api key';
const NONCE_LENGTH = 12;

export async function sealRecord(
  shareWrapper: ShareWrapper,
  context: RecordContext,
  provider: string,
  apiKey: string
): Promise<NewRecord> {
  const dataKey = generateRandomBytes(SHARE_LENGTH);
  const appShare = generateRandomBytes(SHARE_LENGTH);
  const fiducyShare = generateRandomBytes(SHARE_LENGTH);
  const userShare = computeUserShare(dataKey, appShare, fiducyShare);

  const wrappedFiducyShare = await shareWrapper.wrap(context, fiducyShare);

  const nonce = generateRandomBytes(NONCE_LENGTH);
  const additionalData = recordAssociatedData(RECORD_FORMAT_VERSION, context, provider);
  const key = await importDataKey(dataKey);
  const plaintext = encodeText(apiKey);
  const algorithm = { name: 'AES-GCM', iv: nonce, additionalData };
  const encrypted = await crypto.subtle.encrypt(algorithm, key, plaintext);
  for (const secret of [plaintext, dataKey, fiducyShare]) secret.fill(0);

  const record = {
    version: RECORD_FORMAT_VERSION,
    provider,
    nonce: encodeBase64URL(nonce),
    encryptedApiKey: encodeBase64URL(new Uint8Array(encrypted)),
    wrappedFiducyShare
  };
  return { record, appShare, userShare };
}

export async function openSealedRecord(
  shareWrapper: ShareWrapper,
  context: RecordContext,
  record: SealedRecord,
  shares: { appShare: Bytes; userShare: Bytes }
): Promise<Result<OpenedRecord, OpenRecordFailure>> {
  if (record.version !== RECORD_FORMAT_VERSION) return fail('unsupported_version');
  const unwrapped = await shareWrapper.unwrap(context, record.wrappedFiducyShare);
  if (!unwrapped.ok) return unwrapped;

  const fiducyShare = unwrapped.value;
  const { provider } = record;
  const iv = decodeBase64URL(record.nonce);
  const additionalData = recordAssociatedData(record.version, context, provider);
  try {
    const dataKey = combineShares({ ...shares, fiducyShare });
    const key = await importDataKey(dataKey);
    dataKey.fill(0);
    const algorithm = { name: 'AES-GCM', iv, additionalData };
    const ciphertext = decodeBase64URL(record.encryptedApiKey);
    const plaintext = await crypto.subtle.decrypt(algorithm, key, ciphertext);
    const apiKey = new TextDecoder().decode(plaintext);
    new Uint8Array(plaintext).fill(0);
    return succeed({ provider, apiKey });
  } catch {
    return fail('wrong_key_or_tampered');
  } finally {
    fiducyShare.fill(0);
  }
}

function importDataKey(dataKey: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', dataKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function recordAssociatedData(version: number, context: RecordContext, provider: string): Bytes {
  const { appID, userID, recordID } = context;
  return encodeTextFields([RECORD_LABEL, String(version), appID, userID, recordID, provider]);
}
