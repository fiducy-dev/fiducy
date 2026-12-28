import { succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import type { FinishRecordFailure } from '@fiducy/fiducy-share';

import { createDeviceMethod } from './device.ts';
import { encodeWrappedSecret } from './encoding.ts';
import { createPasskeyMethod } from './passkeyMethod.ts';
import { createRecoveryCode } from './recoveryCode.ts';
import type { OpenFailure, PasskeyFailure, PreparedVault } from './types.ts';
import type { UserShareContext, WindowDependencies } from './types.ts';
import { openVault } from './unlock.ts';
import { generateWrappingKey, wrapUserShare } from './wrap.ts';

const FAILURES_WITHOUT_PASSKEY: PasskeyFailure[] = ['prf_unsupported', 'passkeys_unavailable'];

export async function prepareVault(
  dependencies: WindowDependencies
): Promise<Result<PreparedVault, OpenFailure>> {
  const challenge = await dependencies.vault.createChallenge();
  if (!challenge.hasMethods) return prepareFirstMethods(dependencies);

  const opened = await openVault(dependencies, challenge, null);
  if (!opened.ok) return opened;
  const { wrappingKey } = opened.value;
  return succeed({ wrappingKey, firstMethods: [], recoveryCode: null });
}

export async function storeUserShare(
  { vault }: WindowDependencies,
  { wrappingKey, firstMethods }: PreparedVault,
  context: UserShareContext,
  userShare: Bytes
): Promise<Result<null, FinishRecordFailure>> {
  try {
    const { wrapped } = await wrapUserShare(wrappingKey, userShare, context);
    const wrappedUserShare = encodeWrappedSecret(wrapped);
    return await vault.finishRecord({ context, wrappedUserShare, firstMethods });
  } finally {
    wrappingKey.fill(0);
  }
}

async function prepareFirstMethods(
  dependencies: WindowDependencies
): Promise<Result<PreparedVault, PasskeyFailure>> {
  const wrappingKey = generateWrappingKey();
  const passkey = await createPasskeyMethod(dependencies, wrappingKey);
  if (passkey.ok) {
    return succeed({ wrappingKey, firstMethods: [passkey.value], recoveryCode: null });
  }
  if (!FAILURES_WITHOUT_PASSKEY.includes(passkey.error)) return passkey;

  const device = await createDeviceMethod(dependencies.user, wrappingKey);
  const { recoveryCode, method } = await createRecoveryCode(wrappingKey);
  return succeed({ wrappingKey, firstMethods: [device, method], recoveryCode });
}
