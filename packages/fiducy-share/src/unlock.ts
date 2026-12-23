import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { readChallenge, verifyAssertion } from './passkeyAssertion.ts';
import type { AssertionFailure, PasskeyAssertion, PasskeyWithWrappingKey } from './types.ts';
import type { UnlockChallenge, UnlockFailure, UnlockedItems, VaultDependencies } from './types.ts';
import type { VaultUser } from './types.ts';
import { challengeKey, passkeysKey, userShareKey } from './vaultKeys.ts';

const CHALLENGE_LENGTH = 32;
const CHALLENGE_MILLISECONDS = 5 * 60 * 1000;

export async function createUnlockChallenge(
  { userItems }: VaultDependencies,
  user: VaultUser
): Promise<UnlockChallenge> {
  const passkeys = await readPasskeys(userItems, user);
  const challenge = encodeBase64URL(generateRandomBytes(CHALLENGE_LENGTH));
  const expiresAt = new Date(Date.now() + CHALLENGE_MILLISECONDS);
  await userItems.create(challengeKey(user, challenge), 'unused', expiresAt);
  return { challenge, credentialIDs: passkeys.map(({ passkey }) => passkey.credentialID) };
}

export async function unlock(
  { userItems, windowOrigin }: VaultDependencies,
  user: VaultUser,
  recordID: string | null,
  assertion: PasskeyAssertion
): Promise<Result<UnlockedItems, UnlockFailure>> {
  const challenge = readChallenge(assertion);
  if (!challenge) return fail('malformed_assertion');
  if (!(await userItems.take(challengeKey(user, challenge)))) return fail('unknown_challenge');

  const passkeys = await readPasskeys(userItems, user);
  const match = passkeys.find(({ passkey }) => passkey.credentialID === assertion.credentialID);
  if (!match) return fail('unknown_passkey');
  const verified = await verifyAssertion(assertion, match.passkey, windowOrigin);
  if (!verified.ok) return verified;

  const { wrappedWrappingKey } = match;
  if (recordID === null) return succeed({ wrappedWrappingKey, wrappedUserShare: null });
  const wrappedUserShare = await userItems.read(userShareKey({ ...user, recordID }));
  return wrappedUserShare ? succeed({ wrappedWrappingKey, wrappedUserShare }) : fail('no_record');
}

async function readPasskeys(
  userItems: VaultDependencies['userItems'],
  user: VaultUser
): Promise<PasskeyWithWrappingKey[]> {
  const stored = await userItems.read(passkeysKey(user));
  return stored ? (JSON.parse(stored) as PasskeyWithWrappingKey[]) : [];
}
