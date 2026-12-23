import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { readChallenge, verifyAssertion } from './passkeyAssertion.ts';
import type { AssertionFailure, PasskeyAssertion } from './passkeyAssertion.ts';
import type { PasskeyWithWrappingKey, VaultDependencies, VaultUser } from './types.ts';
import { challengeKey, passkeysKey, userShareKey } from './vaultKeys.ts';

const CHALLENGE_LENGTH = 32;
const CHALLENGE_MILLISECONDS = 5 * 60 * 1000;

export interface UnlockChallenge {
  challenge: string;
  // Empty if the user has no passkey yet, so the window knows to create one.
  credentialIds: string[];
}

export interface UnlockedItems {
  wrappedWrappingKey: string;
  // Null when the window only needs the wrapping key, to add another API key.
  wrappedUserShare: string | null;
}

export type UnlockFailure =
  | AssertionFailure
  | 'unknown_challenge'
  | 'unknown_passkey'
  | 'no_record';

export async function createUnlockChallenge(
  { userItems }: VaultDependencies,
  user: VaultUser
): Promise<UnlockChallenge> {
  const passkeys = await readPasskeys(userItems, user);
  const challenge = encodeBase64URL(generateRandomBytes(CHALLENGE_LENGTH));
  const expiresAt = new Date(Date.now() + CHALLENGE_MILLISECONDS);
  await userItems.create(challengeKey(user, challenge), 'unused', expiresAt);
  return { challenge, credentialIds: passkeys.map(({ passkey }) => passkey.credentialId) };
}

// Hands out the user's wrapped items to whoever proves they have the passkey. The user comes from
// the app's connect session.
export async function unlock(
  { userItems, windowOrigin }: VaultDependencies,
  user: VaultUser,
  recordId: string | null,
  assertion: PasskeyAssertion
): Promise<Result<UnlockedItems, UnlockFailure>> {
  // Taking the challenge deletes it, so it works once, even when the rest fails.
  const challenge = readChallenge(assertion);
  if (!challenge) return fail('malformed_assertion');
  if (!(await userItems.take(challengeKey(user, challenge)))) return fail('unknown_challenge');

  const passkeys = await readPasskeys(userItems, user);
  const match = passkeys.find(({ passkey }) => passkey.credentialId === assertion.credentialId);
  if (!match) return fail('unknown_passkey');
  const verified = await verifyAssertion(assertion, match.passkey, windowOrigin);
  if (!verified.ok) return verified;

  const { wrappedWrappingKey } = match;
  if (recordId === null) return succeed({ wrappedWrappingKey, wrappedUserShare: null });
  const wrappedUserShare = await userItems.read(userShareKey({ ...user, recordId }));
  return wrappedUserShare ? succeed({ wrappedWrappingKey, wrappedUserShare }) : fail('no_record');
}

async function readPasskeys(
  userItems: VaultDependencies['userItems'],
  user: VaultUser
): Promise<PasskeyWithWrappingKey[]> {
  const stored = await userItems.read(passkeysKey(user));
  return stored ? (JSON.parse(stored) as PasskeyWithWrappingKey[]) : [];
}
