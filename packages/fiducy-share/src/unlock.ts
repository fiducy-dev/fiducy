import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { readChallenge, verifyAssertion } from './passkeyAssertion.ts';
import type { ItemStore, PasskeyAssertion, StoredUnlockMethod, UnlockChallenge } from './types.ts';
import type { UnlockFailure, UnlockProof, UnlockedItems } from './types.ts';
import type { VaultDependencies, VaultUser } from './types.ts';
import { hashProof, readUnlockMethods } from './unlockMethods.ts';
import { challengeKey, manageTokenKey, userShareKey } from './vaultKeys.ts';

const TOKEN_LENGTH = 32;
const TOKEN_MILLISECONDS = 5 * 60 * 1000;

export async function createUnlockChallenge(
  { userItems }: VaultDependencies,
  user: VaultUser
): Promise<UnlockChallenge> {
  const methods = await readUnlockMethods(userItems, user);
  const challenge = await createToken(userItems, (token) => challengeKey(user, token));
  const credentialIDs = methods.flatMap((method) =>
    method.kind === 'passkey' ? [method.passkey.credentialID] : []
  );
  return { challenge, credentialIDs, hasMethods: methods.length > 0 };
}

export async function unlock(
  dependencies: VaultDependencies,
  user: VaultUser,
  recordID: string | null,
  proof: UnlockProof
): Promise<Result<UnlockedItems, UnlockFailure>> {
  const method =
    proof.kind === 'passkey'
      ? await checkPasskey(dependencies, user, proof.assertion)
      : await checkSecret(dependencies, user, proof.proof);
  if (!method.ok) return method;

  const { userItems } = dependencies;
  const { kind, wrappedWrappingKey } = method.value;
  const wrappedUserShare =
    recordID === null ? null : await userItems.read(userShareKey({ ...user, recordID }));
  if (recordID !== null && !wrappedUserShare) return fail('no_record');
  const manageToken =
    kind === 'device' ? null : await createToken(userItems, (token) => manageTokenKey(user, token));
  return succeed({ wrappedWrappingKey, wrappedUserShare, manageToken });
}

async function checkPasskey(
  { userItems, windowOrigin }: VaultDependencies,
  user: VaultUser,
  assertion: PasskeyAssertion
): Promise<Result<StoredUnlockMethod, UnlockFailure>> {
  const challenge = readChallenge(assertion);
  if (!challenge) return fail('malformed_assertion');
  if (!(await userItems.take(challengeKey(user, challenge)))) return fail('unknown_challenge');

  for (const method of await readUnlockMethods(userItems, user)) {
    if (method.kind !== 'passkey') continue;
    if (method.passkey.credentialID !== assertion.credentialID) continue;
    const verified = await verifyAssertion(assertion, method.passkey, windowOrigin);
    return verified.ok ? succeed(method) : verified;
  }
  return fail('unknown_method');
}

async function checkSecret(
  { userItems }: VaultDependencies,
  user: VaultUser,
  proof: string
): Promise<Result<StoredUnlockMethod, UnlockFailure>> {
  const proofHash = await hashProof(proof);
  const methods = await readUnlockMethods(userItems, user);
  const method = methods.find(
    (stored) => stored.kind !== 'passkey' && stored.proofHash === proofHash
  );
  return method ? succeed(method) : fail('unknown_method');
}

async function createToken(
  userItems: ItemStore,
  nameKey: (token: string) => string
): Promise<string> {
  const token = encodeBase64URL(generateRandomBytes(TOKEN_LENGTH));
  const expiresAt = new Date(Date.now() + TOKEN_MILLISECONDS);
  await userItems.create(nameKey(token), 'unused', expiresAt);
  return token;
}
