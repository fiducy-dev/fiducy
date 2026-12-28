import { afterEach, describe, expect, it } from 'bun:test';
import { setSystemTime } from 'bun:test';

import { createUnlockChallenge, deleteRecord, unlock } from '../src';
import { verifyAssertion } from '../src/passkeyAssertion.ts';
import { WINDOW_ORIGIN, createTestPasskey } from './testPasskey.ts';
import type { AssertionChanges } from './testPasskey.ts';
import { addFirstKey, createTestVault, unwrap, user } from './testVault.ts';

afterEach(() => {
  setSystemTime();
});

describe('unlocking', () => {
  it('hands the wrapped items to the owner of the passkey', async () => {
    const vault = createTestVault();
    const { recordID, testPasskey } = await addFirstKey(vault);
    const { challenge, credentialIDs } = await createUnlockChallenge(vault, user);
    expect(credentialIDs).toEqual([testPasskey.passkey.credentialID]);

    const unlocked = await unlock(vault, user, recordID, {
      kind: 'passkey',
      assertion: await testPasskey.sign(challenge)
    });
    expect(unwrap(unlocked)).toEqual({
      wrappedWrappingKey: 'wrapped-key',
      wrappedUserShare: 'wrapped-share',
      manageToken: expect.any(String)
    });
  });

  it('hands out only the wrapping key when no record is asked for', async () => {
    const vault = createTestVault();
    const { testPasskey } = await addFirstKey(vault);
    const { challenge } = await createUnlockChallenge(vault, user);
    const unlocked = await unlock(vault, user, null, {
      kind: 'passkey',
      assertion: await testPasskey.sign(challenge)
    });
    expect(unwrap(unlocked).wrappedUserShare).toBeNull();
  });

  it('says there is no passkey yet with an empty list', async () => {
    expect((await createUnlockChallenge(createTestVault(), user)).credentialIDs).toEqual([]);
  });

  it('accepts each challenge once, even after a failed try', async () => {
    const vault = createTestVault();
    const { recordID, testPasskey } = await addFirstKey(vault);
    const { challenge } = await createUnlockChallenge(vault, user);
    const badAssertion = await testPasskey.sign(challenge, { origin: 'https://evil.test' });
    const wrongOrigin = await unlock(vault, user, recordID, {
      kind: 'passkey',
      assertion: badAssertion
    });
    expect(wrongOrigin).toEqual({ ok: false, error: 'wrong_origin' });
    const again = await unlock(vault, user, recordID, {
      kind: 'passkey',
      assertion: await testPasskey.sign(challenge)
    });
    expect(again).toEqual({ ok: false, error: 'unknown_challenge' });
  });

  it('refuses a challenge that is old, made up or given to someone else', async () => {
    const vault = createTestVault();
    const { recordID, testPasskey } = await addFirstKey(vault);
    const tryChallenge = async (challenge: string) =>
      unlock(vault, user, recordID, {
        kind: 'passkey',
        assertion: await testPasskey.sign(challenge)
      });
    const refused = { ok: false, error: 'unknown_challenge' } as const;

    const forOther = await createUnlockChallenge(vault, { ...user, userID: 'user_2' });
    expect(await tryChallenge(forOther.challenge)).toEqual(refused);
    expect(await tryChallenge('made-up')).toEqual(refused);
    const old = await createUnlockChallenge(vault, user);
    setSystemTime(new Date(Date.now() + 6 * 60 * 1000));
    expect(await tryChallenge(old.challenge)).toEqual(refused);
  });

  it('refuses a passkey that is not on this account', async () => {
    const vault = createTestVault();
    const { recordID } = await addFirstKey(vault);
    const { challenge } = await createUnlockChallenge(vault, user);
    const stranger = await createTestPasskey();
    const unlocked = await unlock(vault, user, recordID, {
      kind: 'passkey',
      assertion: await stranger.sign(challenge)
    });
    expect(unlocked).toEqual({ ok: false, error: 'unknown_method' });
  });

  it('refuses a stranger who claims the ID of the real passkey', async () => {
    const vault = createTestVault();
    const { recordID, testPasskey } = await addFirstKey(vault);
    const { challenge } = await createUnlockChallenge(vault, user);
    const stranger = await createTestPasskey();
    const { credentialID } = testPasskey.passkey;
    const assertion = { ...(await stranger.sign(challenge)), credentialID };
    const unlocked = await unlock(vault, user, recordID, { kind: 'passkey', assertion });
    expect(unlocked).toEqual({ ok: false, error: 'invalid_signature' });
  });

  it('finds nothing after the record was deleted', async () => {
    const vault = createTestVault();
    const { context, recordID, testPasskey } = await addFirstKey(vault);
    await deleteRecord(vault, context);
    const { challenge } = await createUnlockChallenge(vault, user);
    const unlocked = await unlock(vault, user, recordID, {
      kind: 'passkey',
      assertion: await testPasskey.sign(challenge)
    });
    expect(unlocked).toEqual({ ok: false, error: 'no_record' });
  });

  it('refuses an assertion that is not one', async () => {
    const assertion = { credentialID: '', clientDataJSON: 'e30', authenticatorData: '' };
    const unlocked = await unlock(createTestVault(), user, null, {
      kind: 'passkey',
      assertion: { ...assertion, signature: '' }
    });
    expect(unlocked).toEqual({ ok: false, error: 'malformed_assertion' });
  });
});

describe('checking a passkey signature', () => {
  it('accepts many signatures from both kinds of passkey', async () => {
    for (const algorithm of ['ES256', 'RS256'] as const) {
      const { passkey, sign } = await createTestPasskey(algorithm);
      for (let index = 0; index < 600; index += 1) {
        const assertion = await sign(`challenge-${index}`);
        expect((await verifyAssertion(assertion, passkey, WINDOW_ORIGIN)).ok).toBe(true);
      }
    }
  });

  const cases: Array<{ name: string; changes: AssertionChanges; error: string }> = [
    { name: 'a signup', changes: { type: 'webauthn.create' }, error: 'malformed_assertion' },
    { name: 'another site', changes: { origin: 'https://evil.test' }, error: 'wrong_origin' },
    { name: 'an iframe', changes: { crossOrigin: true }, error: 'wrong_origin' },
    { name: 'another domain', changes: { relyingPartyID: 'evil.test' }, error: 'wrong_origin' },
    { name: 'no touch', changes: { flags: 0x04 }, error: 'user_not_verified' },
    { name: 'no face or PIN', changes: { flags: 0x01 }, error: 'user_not_verified' }
  ];
  for (const { name, changes, error } of cases) {
    it(`refuses ${name}`, async () => {
      const { passkey, sign } = await createTestPasskey();
      const verified = await verifyAssertion(await sign('x', changes), passkey, WINDOW_ORIGIN);
      expect(verified).toEqual({ ok: false, error } as typeof verified);
    });
  }

  it('refuses broken signatures without crashing', async () => {
    const { passkey, sign } = await createTestPasskey();
    const assertion = await sign('x');
    const { signature } = assertion;
    for (const broken of ['', 'MA', signature.slice(0, 40), `${signature}AAAA`, 'MAYCAQECAQE']) {
      const changed = { ...assertion, signature: broken };
      expect((await verifyAssertion(changed, passkey, WINDOW_ORIGIN)).ok).toBe(false);
    }
  });
});
