import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL, encodeText } from './encoding.ts';
import { encodeTextFields, generateRandomBytes } from './encoding.ts';
import type { ShareSource, UnwrapShareFailure } from './shareSource.ts';
import { combineShares, computeUserShare } from './split.ts';
import { RECORD_FORMAT_VERSION, SHARE_LENGTH } from './types.ts';
import type { RecordContext } from './types.ts';

const RECORD_LABEL = 'fiducy api key';
const NONCE_LENGTH = 12;

// What Fiducy stores for one API key.
export interface SealedRecord {
  version: number;
  provider: string;
  nonce: string;
  encryptedApiKey: string;
  wrappedFiducyShare: string;
}

export interface NewRecord {
  record: SealedRecord;
  appShare: Bytes;
  userShare: Bytes;
}

export interface OpenedRecord {
  // The only provider the enclave may send this API key to.
  provider: string;
  apiKey: string;
}

export type OpenRecordFailure = UnwrapShareFailure | 'unsupported_version';

// Runs in the enclave. The data key exists only inside this function.
export async function sealRecord(
  shareSource: ShareSource,
  context: RecordContext,
  provider: string,
  apiKey: string
): Promise<NewRecord> {
  const { fiducyShare, wrappedFiducyShare } = await shareSource.generate(context);
  const appShare = generateRandomBytes(SHARE_LENGTH);
  const dataKey = generateRandomBytes(SHARE_LENGTH);
  const userShare = computeUserShare(dataKey, appShare, fiducyShare);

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

// Runs in the enclave for each call. The caller wipes the two shares it passes in.
export async function openSealedRecord(
  shareSource: ShareSource,
  context: RecordContext,
  record: SealedRecord,
  shares: { appShare: Bytes; userShare: Bytes }
): Promise<Result<OpenedRecord, OpenRecordFailure>> {
  if (record.version !== RECORD_FORMAT_VERSION) return fail('unsupported_version');
  const unwrapped = await shareSource.unwrap(context, record.wrappedFiducyShare);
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
    // A share of the wrong length lands here too.
    return fail('wrong_key_or_tampered');
  } finally {
    fiducyShare.fill(0);
  }
}

function importDataKey(dataKey: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', dataKey, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// The provider is in here so nobody with access to the database can point a key at another one.
function recordAssociatedData(version: number, context: RecordContext, provider: string): Bytes {
  const { appId, userId, recordId } = context;
  return encodeTextFields([RECORD_LABEL, String(version), appId, userId, recordId, provider]);
}
