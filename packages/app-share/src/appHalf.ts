import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { openMessage, sealMessage } from '@fiducy/enclave-channel';
import type { EnclaveKey, OpenFailure, SealingKeyPair } from '@fiducy/enclave-channel';

import { decodeAppHalfContent, encodeAppHalfContent } from './appHalfContent.ts';
import type { AppHalfContent, AppShareContext } from './types.ts';

export async function sealAppHalf(
  enclaveKey: EnclaveKey,
  content: AppHalfContent,
  context: AppShareContext,
  requestID: string
): Promise<Bytes> {
  return sealMessage(enclaveKey, encodeAppHalfContent(content), bindAppHalf(context, requestID));
}

export async function openAppHalf(
  enclaveKeyPair: SealingKeyPair,
  appHalf: Bytes,
  context: AppShareContext,
  requestID: string
): Promise<Result<AppHalfContent, OpenFailure>> {
  const opened = await openMessage(enclaveKeyPair, appHalf, bindAppHalf(context, requestID));
  if (!opened.ok) return opened;
  const content = decodeAppHalfContent(opened.value);
  opened.value.fill(0);
  return content ? succeed(content) : fail('malformed');
}

function bindAppHalf({ appID, userID, recordID }: AppShareContext, requestID: string) {
  return { label: 'fiducy app half', ids: [appID, userID, recordID, requestID] };
}
