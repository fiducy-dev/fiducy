import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL } from './encoding.ts';
import { generateRandomBytes, hashBytes } from './encoding.ts';
import type { ChangeMethodFailure, ItemStore, MethodSummary, NewUnlockMethod } from './types.ts';
import type { StoredUnlockMethod, VaultDependencies, VaultUser } from './types.ts';
import { manageTokenKey, unlockMethodsKey } from './vaultKeys.ts';

const METHOD_ID_LENGTH = 16;
const REMEMBERED_DEVICE_MILLISECONDS = 14 * 24 * 60 * 60 * 1000;
const MAXIMUM_ATTEMPTS = 5;

export async function createUnlockMethods(
  userItems: ItemStore,
  user: VaultUser,
  newMethods: NewUnlockMethod[]
): Promise<boolean> {
  const hasPasskey = newMethods.some(({ kind }) => kind === 'passkey');
  const methods = await Promise.all(newMethods.map((method) => toStored(method, hasPasskey)));
  return userItems.create(unlockMethodsKey(user), JSON.stringify(methods));
}

export async function readUnlockMethods(
  userItems: ItemStore,
  user: VaultUser
): Promise<StoredUnlockMethod[]> {
  const stored = await userItems.read(unlockMethodsKey(user));
  return stored ? parseMethods(stored) : [];
}

export async function listUnlockMethods(
  { userItems }: VaultDependencies,
  user: VaultUser
): Promise<MethodSummary[]> {
  const methods = await readUnlockMethods(userItems, user);
  return methods.map(({ id, kind, addedAt, expiresAt }) => ({ id, kind, addedAt, expiresAt }));
}

export async function addUnlockMethod(
  dependencies: VaultDependencies,
  user: VaultUser,
  manageToken: string,
  newMethod: NewUnlockMethod
): Promise<Result<null, ChangeMethodFailure>> {
  return changeMethods(dependencies, user, manageToken, async (methods) => {
    const hasPasskey = methods.some(({ kind }) => kind === 'passkey');
    return succeed([...methods, await toStored(newMethod, hasPasskey)]);
  });
}

export async function removeUnlockMethod(
  dependencies: VaultDependencies,
  user: VaultUser,
  manageToken: string,
  methodID: string
): Promise<Result<null, ChangeMethodFailure>> {
  return changeMethods(dependencies, user, manageToken, async (methods) => {
    const remaining = methods.filter(({ id }) => id !== methodID);
    if (remaining.length === methods.length) return fail('unknown_method');
    return isLasting(remaining) ? succeed(remaining) : fail('last_method');
  });
}

export async function mayManage(
  { userItems }: VaultDependencies,
  user: VaultUser,
  manageToken: string
): Promise<boolean> {
  return (await userItems.read(manageTokenKey(user, manageToken))) !== null;
}

export function isLasting(methods: ReadonlyArray<Pick<NewUnlockMethod, 'kind'>>): boolean {
  return methods.some(({ kind }) => kind !== 'device');
}

export async function hashProof(proof: string): Promise<string> {
  return encodeBase64URL(await hashBytes(decodeBase64URL(proof)));
}

async function changeMethods(
  dependencies: VaultDependencies,
  user: VaultUser,
  manageToken: string,
  change: (
    methods: StoredUnlockMethod[]
  ) => Promise<Result<StoredUnlockMethod[], ChangeMethodFailure>>
): Promise<Result<null, ChangeMethodFailure>> {
  if (!(await mayManage(dependencies, user, manageToken))) return fail('unknown_manage_token');
  const { userItems } = dependencies;
  for (let attempt = 0; attempt < MAXIMUM_ATTEMPTS; attempt += 1) {
    const stored = await userItems.read(unlockMethodsKey(user));
    if (!stored) return fail('unknown_method');
    const changed = await change(parseMethods(stored));
    if (!changed.ok) return changed;
    const newValue = JSON.stringify(changed.value);
    if (await userItems.replace(unlockMethodsKey(user), stored, newValue)) return succeed(null);
  }
  return fail('too_many_changes');
}

function parseMethods(stored: string): StoredUnlockMethod[] {
  const methods = JSON.parse(stored) as StoredUnlockMethod[];
  return methods.filter(({ expiresAt }) => expiresAt === null || expiresAt > Date.now());
}

async function toStored(
  newMethod: NewUnlockMethod,
  hasPasskey: boolean
): Promise<StoredUnlockMethod> {
  const addedAt = Date.now();
  const id = encodeBase64URL(generateRandomBytes(METHOD_ID_LENGTH));
  if (newMethod.kind === 'passkey') return { id, addedAt, expiresAt: null, ...newMethod };

  const { kind, proof, wrappedWrappingKey } = newMethod;
  const isRemembered = kind === 'device' && hasPasskey;
  const expiresAt = isRemembered ? addedAt + REMEMBERED_DEVICE_MILLISECONDS : null;
  return { id, addedAt, expiresAt, kind, proofHash: await hashProof(proof), wrappedWrappingKey };
}
