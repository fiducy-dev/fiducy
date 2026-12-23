import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import type { UnlockChallenge } from '@fiducy/fiducy-share';

import { decodeBase64URL, decodeWrappedSecret } from './encoding.ts';
import { usePasskey } from './passkey.ts';
import type { OpenFailure, UserShareContext, WindowDependencies } from './types.ts';
import type { WrappingKeyAndShare } from './types.ts';
import { derivePrfKey, unwrapUserShare, unwrapWrappingKey } from './wrap.ts';

export async function unlockUserShare(
  dependencies: WindowDependencies,
  context: UserShareContext
): Promise<Result<Bytes, OpenFailure>> {
  const challenge = await dependencies.vault.createChallenge();
  if (challenge.credentialIDs.length === 0) return fail('unknown_passkey');

  const opened = await openWithPasskey(dependencies, challenge, context.recordID);
  if (!opened.ok) return opened;
  const { wrappingKey, wrappedUserShare } = opened.value;
  try {
    const wrapped = decodeWrappedSecret(wrappedUserShare ?? '');
    if (!wrapped) return fail('malformed_item');
    return await unwrapUserShare(wrappingKey, { context, wrapped });
  } finally {
    wrappingKey.fill(0);
  }
}

export async function openWithPasskey(
  { vault, relyingPartyID }: WindowDependencies,
  { challenge, credentialIDs }: UnlockChallenge,
  recordID: string | null
): Promise<Result<WrappingKeyAndShare, OpenFailure>> {
  const challengeBytes = decodeBase64URL(challenge);
  const decodedIDs = credentialIDs.map(decodeBase64URL).filter((id) => id !== null);
  if (!challengeBytes) return fail('malformed_item');

  const used = await usePasskey({
    relyingPartyID,
    challenge: challengeBytes,
    credentialIDs: decodedIDs
  });
  if (!used.ok) return used;
  const { credentialID, prfOutput, assertion } = used.value;
  const prfKey = await derivePrfKey(prfOutput, credentialID);
  prfOutput.fill(0);

  const unlocked = await vault.unlock(recordID, assertion);
  if (!unlocked.ok) return unlocked;
  const wrapped = decodeWrappedSecret(unlocked.value.wrappedWrappingKey);
  if (!wrapped) return fail('malformed_item');
  const wrappingKey = await unwrapWrappingKey(prfKey, { credentialID, wrapped });
  if (!wrappingKey.ok) return wrappingKey;
  const { wrappedUserShare } = unlocked.value;
  return succeed({ wrappingKey: wrappingKey.value, wrappedUserShare });
}
