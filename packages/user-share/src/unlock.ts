import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import type { UnlockChallenge, UnlockProof } from '@fiducy/fiducy-share';

import { forgetDevice, readDeviceKeys } from './device.ts';
import { decodeBase64URL, decodeWrappedSecret } from './encoding.ts';
import { usePasskey } from './passkey.ts';
import { deriveRecoveryKeys } from './recoveryCode.ts';
import type { OpenFailure, OpenedVault, PrfKey, UserShareContext } from './types.ts';
import type { WindowDependencies } from './types.ts';
import { derivePrfKey, unwrapUserShare, unwrapWrappingKey } from './wrap.ts';

export async function openVault(
  dependencies: WindowDependencies,
  challenge: UnlockChallenge,
  recordID: string | null
): Promise<Result<OpenedVault, OpenFailure>> {
  const deviceKeys = await readDeviceKeys(dependencies.user);
  if (deviceKeys) {
    const proof: UnlockProof = { kind: 'secret', proof: deviceKeys.proof };
    const opened = await openWithKey(dependencies, deviceKeys.prfKey, proof, recordID);
    if (opened.ok || opened.error !== 'unknown_method') return opened;
    await forgetDevice(dependencies.user);
  }
  return openWithPasskey(dependencies, challenge, recordID);
}

export async function openWithPasskey(
  dependencies: WindowDependencies,
  { challenge, credentialIDs }: UnlockChallenge,
  recordID: string | null
): Promise<Result<OpenedVault, OpenFailure>> {
  if (credentialIDs.length === 0) return fail('unknown_method');
  const decodedIDs = credentialIDs.map(decodeBase64URL).filter((id) => id !== null);
  const challengeBytes = decodeBase64URL(challenge);
  if (!challengeBytes) return fail('malformed_item');

  const { relyingPartyID } = dependencies;
  const used = await usePasskey({
    relyingPartyID,
    challenge: challengeBytes,
    credentialIDs: decodedIDs
  });
  if (!used.ok) return used;
  const { credentialID, prfOutput, assertion } = used.value;
  const prfKey = await derivePrfKey(prfOutput, credentialID);
  prfOutput.fill(0);
  return openWithKey(dependencies, prfKey, { kind: 'passkey', assertion }, recordID);
}

export async function openWithRecoveryCode(
  dependencies: WindowDependencies,
  recoveryCode: string,
  recordID: string | null
): Promise<Result<OpenedVault, OpenFailure>> {
  const { prfKey, proof } = await deriveRecoveryKeys(recoveryCode);
  return openWithKey(dependencies, prfKey, { kind: 'secret', proof }, recordID);
}

export async function readUserShare(
  { wrappingKey, wrappedUserShare }: OpenedVault,
  context: UserShareContext
): Promise<Result<Bytes, OpenFailure>> {
  const wrapped = decodeWrappedSecret(wrappedUserShare ?? '');
  if (!wrapped) return fail('malformed_item');
  return unwrapUserShare(wrappingKey, { context, wrapped });
}

async function openWithKey(
  { vault }: WindowDependencies,
  prfKey: PrfKey,
  proof: UnlockProof,
  recordID: string | null
): Promise<Result<OpenedVault, OpenFailure>> {
  const unlocked = await vault.unlock(recordID, proof);
  if (!unlocked.ok) return unlocked;
  const { wrappedWrappingKey, wrappedUserShare, manageToken } = unlocked.value;
  const wrapped = decodeWrappedSecret(wrappedWrappingKey);
  if (!wrapped) return fail('malformed_item');

  const { credentialID } = prfKey;
  const wrappingKey = await unwrapWrappingKey(prfKey, { credentialID, wrapped });
  if (!wrappingKey.ok) return wrappingKey;
  return succeed({ wrappingKey: wrappingKey.value, wrappedUserShare, manageToken });
}
