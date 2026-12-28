import { afterEach, describe, expect, it, setSystemTime } from 'bun:test';

import { addUnlockMethod, createUnlockChallenge, finishRecord } from '../src';
import { listUnlockMethods, removeUnlockMethod, startRecord, unlock } from '../src';
import type { NewUnlockMethod, VaultDependencies } from '../src';
import { encodeBase64URL, generateRandomBytes } from '../src/encoding.ts';
import { createTestPasskey } from './testPasskey.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap, user } from './testVault.ts';

const DAY = 24 * 60 * 60 * 1000;
const UNKNOWN_METHOD = { ok: false, error: 'unknown_method' } as const;

afterEach(() => {
  setSystemTime();
});

function createSecretMethod(kind: 'device' | 'recovery_code') {
  const proof = encodeBase64URL(generateRandomBytes(32));
  return { kind, proof, wrappedWrappingKey: `wrapped-for-${kind}` } satisfies NewUnlockMethod;
}

async function unlockWithPasskey(
  vault: VaultDependencies,
  testPasskey: Awaited<ReturnType<typeof createTestPasskey>>
) {
  const { challenge } = await createUnlockChallenge(vault, user);
  const assertion = await testPasskey.sign(challenge);
  return unlock(vault, user, null, { kind: 'passkey', assertion });
}

async function startWithPasskey() {
  const vault = createTestVault();
  const { testPasskey, recordID } = await addFirstKey(vault);
  const { manageToken } = unwrap(await unlockWithPasskey(vault, testPasskey));
  return { vault, testPasskey, recordID, manageToken: manageToken ?? '' };
}

function unlockWithSecret(vault: VaultDependencies, proof: string, recordID: string | null = null) {
  return unlock(vault, user, recordID, { kind: 'secret', proof });
}

describe('adding another way to unlock', () => {
  it('opens the same record with a second passkey', async () => {
    const { vault, manageToken } = await startWithPasskey();
    const second = await createTestPasskey();
    const method = { passkey: second.passkey, wrappedWrappingKey: 'wrapped-for-second' };
    unwrap(await addUnlockMethod(vault, user, manageToken, { kind: 'passkey', ...method }));
    const unlocked = unwrap(await unlockWithPasskey(vault, second));
    expect(unlocked.wrappedWrappingKey).toBe('wrapped-for-second');
  });

  it('opens the same record with a recovery code', async () => {
    const { vault, manageToken, recordID } = await startWithPasskey();
    const recovery = createSecretMethod('recovery_code');
    unwrap(await addUnlockMethod(vault, user, manageToken, recovery));
    expect(unwrap(await unlockWithSecret(vault, recovery.proof, recordID))).toEqual({
      wrappedWrappingKey: 'wrapped-for-recovery_code',
      wrappedUserShare: 'wrapped-share',
      manageToken: expect.any(String)
    });
    const guessed = encodeBase64URL(generateRandomBytes(32));
    expect(await unlockWithSecret(vault, guessed)).toEqual(UNKNOWN_METHOD);
  });

  it('refuses without a recent unlock by the same user', async () => {
    const { vault, manageToken } = await startWithPasskey();
    const recovery = createSecretMethod('recovery_code');
    const refused = { ok: false, error: 'unknown_manage_token' } as const;
    expect(await addUnlockMethod(vault, user, 'made-up', recovery)).toEqual(refused);
    const otherUser = { ...user, userID: 'user_2' };
    expect(await addUnlockMethod(vault, otherUser, manageToken, recovery)).toEqual(refused);
    setSystemTime(new Date(Date.now() + 6 * 60 * 1000));
    expect(await addUnlockMethod(vault, user, manageToken, recovery)).toEqual(refused);
  });

  it('keeps every change when several arrive at the same moment', async () => {
    const { vault, manageToken } = await startWithPasskey();
    const added = await Promise.all(
      Array.from({ length: 4 }, () =>
        addUnlockMethod(vault, user, manageToken, createSecretMethod('recovery_code'))
      )
    );
    const kept = await listUnlockMethods(vault, user);
    expect(kept).toHaveLength(1 + added.filter(({ ok }) => ok).length);
    expect(added.every(({ ok }) => ok)).toBe(true);
  });

  it('never stores a proof or shows it in the list', async () => {
    const { vault, manageToken } = await startWithPasskey();
    const recovery = createSecretMethod('recovery_code');
    unwrap(await addUnlockMethod(vault, user, manageToken, recovery));
    const stored = await vault.userItems.read(
      JSON.stringify(['unlock-methods', user.appID, user.userID])
    );
    expect(stored).toContain('wrapped-for-recovery_code');
    expect(stored).not.toContain(recovery.proof);
    const [, listed] = await listUnlockMethods(vault, user);
    expect(Object.keys(listed ?? {}).sort()).toEqual(['addedAt', 'expiresAt', 'id', 'kind']);
  });
});

describe('a remembered device', () => {
  it('unlocks for two weeks and can not change anything', async () => {
    const { vault, manageToken } = await startWithPasskey();
    const device = createSecretMethod('device');
    unwrap(await addUnlockMethod(vault, user, manageToken, device));
    const start = Date.now();
    setSystemTime(new Date(start + 14 * DAY - 1000));
    expect(unwrap(await unlockWithSecret(vault, device.proof)).manageToken).toBeNull();
    setSystemTime(new Date(start + 14 * DAY + 1000));
    expect(await unlockWithSecret(vault, device.proof)).toEqual(UNKNOWN_METHOD);
  });

  it('does not expire for a user who has no passkey', async () => {
    const vault = createTestVault();
    const { recordID } = await startRecord(vault, user, 'openai', API_KEY);
    const device = createSecretMethod('device');
    const input = { context: { ...user, recordID }, wrappedUserShare: 'wrapped-share' };
    const alone = await finishRecord(vault, { ...input, firstMethods: [device] });
    expect(alone).toEqual({ ok: false, error: 'method_missing' });

    const firstMethods = [device, createSecretMethod('recovery_code')];
    unwrap(await finishRecord(vault, { ...input, firstMethods }));
    setSystemTime(new Date(Date.now() + 365 * DAY));
    expect((await unlockWithSecret(vault, device.proof)).ok).toBe(true);
  });
});

describe('removing a way to unlock', () => {
  it('stops it at once and keeps the last one', async () => {
    const { vault, testPasskey, manageToken } = await startWithPasskey();
    const recovery = createSecretMethod('recovery_code');
    unwrap(await addUnlockMethod(vault, user, manageToken, recovery));
    unwrap(await addUnlockMethod(vault, user, manageToken, createSecretMethod('device')));
    const [passkey, code] = await listUnlockMethods(vault, user);

    unwrap(await removeUnlockMethod(vault, user, manageToken, passkey?.id ?? ''));
    expect(await unlockWithPasskey(vault, testPasskey)).toEqual(UNKNOWN_METHOD);
    expect((await unlockWithSecret(vault, recovery.proof)).ok).toBe(true);
    expect(await removeUnlockMethod(vault, user, manageToken, code?.id ?? '')).toEqual({
      ok: false,
      error: 'last_method'
    });
    expect(await removeUnlockMethod(vault, user, manageToken, 'missing')).toEqual(UNKNOWN_METHOD);
  });
});
