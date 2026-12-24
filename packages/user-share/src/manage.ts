import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import type { NewUnlockMethod } from '@fiducy/fiducy-share';

import { createDeviceMethod } from './device.ts';
import { createPasskeyMethod } from './passkeyMethod.ts';
import { createRecoveryCode } from './recoveryCode.ts';
import type { AddMethodFailure, OpenedVault, WindowDependencies } from './types.ts';

export async function addPasskey(
  dependencies: WindowDependencies,
  opened: OpenedVault
): Promise<Result<null, AddMethodFailure>> {
  const passkey = await createPasskeyMethod(dependencies, opened.wrappingKey);
  return passkey.ok ? addMethod(dependencies, opened, passkey.value) : passkey;
}

export async function addRecoveryCode(
  dependencies: WindowDependencies,
  opened: OpenedVault
): Promise<Result<string, AddMethodFailure>> {
  const { recoveryCode, method } = await createRecoveryCode(opened.wrappingKey);
  const added = await addMethod(dependencies, opened, method);
  return added.ok ? succeed(recoveryCode) : added;
}

export async function rememberDevice(
  dependencies: WindowDependencies,
  opened: OpenedVault
): Promise<Result<null, AddMethodFailure>> {
  const device = await createDeviceMethod(dependencies.user, opened.wrappingKey);
  return addMethod(dependencies, opened, device);
}

async function addMethod(
  { vault }: WindowDependencies,
  { manageToken }: OpenedVault,
  method: NewUnlockMethod
): Promise<Result<null, AddMethodFailure>> {
  return manageToken ? vault.addMethod(manageToken, method) : fail('unknown_manage_token');
}
