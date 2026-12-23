import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import type { FinishRecordFailure } from '@fiducy/fiducy-share';

import { encodeBase64URL, encodeWrappedSecret } from './encoding.ts';
import { createPasskey } from './passkey.ts';
import type { OpenedWrappingKey, PasskeyFailure } from './types.ts';
import type { OpenFailure, UserShareContext, WindowDependencies } from './types.ts';
import { openWithPasskey } from './unlock.ts';
import { derivePrfKey, generateWrappingKey, wrapUserShare, wrapWrappingKey } from './wrap.ts';

export async function openWrappingKey(
  dependencies: WindowDependencies,
  accountName: string
): Promise<Result<OpenedWrappingKey, OpenFailure>> {
  const challenge = await dependencies.vault.createChallenge();
  if (challenge.credentialIDs.length === 0) {
    return createFirstPasskey(dependencies.relyingPartyID, accountName);
  }

  const opened = await openWithPasskey(dependencies, challenge, null);
  if (!opened.ok) return opened;
  return succeed({ wrappingKey: opened.value.wrappingKey, firstPasskey: null });
}

export async function storeUserShare(
  { vault }: WindowDependencies,
  { wrappingKey, firstPasskey }: OpenedWrappingKey,
  context: UserShareContext,
  userShare: Bytes
): Promise<Result<null, FinishRecordFailure>> {
  try {
    const { wrapped } = await wrapUserShare(wrappingKey, userShare, context);
    const wrappedUserShare = encodeWrappedSecret(wrapped);
    return await vault.finishRecord({ context, wrappedUserShare, firstPasskey });
  } finally {
    wrappingKey.fill(0);
  }
}

async function createFirstPasskey(
  relyingPartyID: string,
  accountName: string
): Promise<Result<OpenedWrappingKey, PasskeyFailure>> {
  const created = await createPasskey({ relyingPartyID, accountName });
  if (!created.ok) return fail(created.error);

  const { credentialID, userHandle, publicKey, publicKeyAlgorithm, prfOutput } = created.value;
  const prfKey = await derivePrfKey(prfOutput, credentialID);
  prfOutput.fill(0);
  const wrappingKey = generateWrappingKey();
  const { wrapped } = await wrapWrappingKey(prfKey, wrappingKey);
  const passkey = {
    credentialID: encodeBase64URL(credentialID),
    userHandle: encodeBase64URL(userHandle),
    publicKey: encodeBase64URL(publicKey),
    publicKeyAlgorithm
  };
  const firstPasskey = { passkey, wrappedWrappingKey: encodeWrappedSecret(wrapped) };
  return succeed({ wrappingKey, firstPasskey });
}
