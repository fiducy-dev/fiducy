import { describe, expect, it } from 'bun:test';

import { decodeBase64URL } from '@fiducy/enclave-channel';
import { acceptHandle, exportAppPublicKey, generateShareSecret, loadAppKeyring } from '../src';
import { rotateStoredShare } from '../src';
import type { AppKeyring } from '../src';
import { sealHandle } from '../src/enclave.ts';
import { openStoredShare } from '../src/storedShare.ts';
import { randomBytes } from './testEnclave.ts';

const user = { appID: 'app_1', userID: 'user_1' };

async function sealFor(keyring: AppKeyring, appShare = randomBytes(32), recordID = 'record_1') {
  const publicKey = decodeBase64URL(exportAppPublicKey(keyring));
  if (!publicKey) throw new Error('Bad public key');
  return sealHandle(publicKey, appShare, { ...user, recordID });
}

function unwrap<Value>(result: { ok: true; value: Value } | { ok: false; error: unknown }): Value {
  if (!result.ok) throw new Error(`Unexpected failure: ${result.error}`);
  return result.value;
}

describe('accepting a handle', () => {
  it('stores the share the enclave sent, and nothing readable', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const appShare = randomBytes(32);
    const handle = await sealFor(keyring, appShare);

    const accepted = unwrap(await acceptHandle(keyring, handle, user));
    expect(accepted.recordID).toBe('record_1');
    const stored = Buffer.from(accepted.storedShare.replace('fiducy_stored_', ''), 'base64url');
    expect(stored.includes(appShare)).toBe(false);
    expect(keyring.current.storageKey.algorithm).toHaveProperty('length', 256);

    const opened = unwrap(await openStoredShare(keyring, accepted.storedShare, user));
    expect(opened).toEqual({ recordID: 'record_1', appShare });
  });

  it('works again after a restart with the same secret', async () => {
    const secret = generateShareSecret();
    const appShare = randomBytes(32);
    const handle = await sealFor(await loadAppKeyring(secret), appShare);
    const { storedShare } = unwrap(await acceptHandle(await loadAppKeyring(secret), handle, user));

    const opened = await openStoredShare(await loadAppKeyring(secret), storedShare, user);
    expect(unwrap(opened).appShare).toEqual(appShare);
  });

  it('refuses a handle made for another user or app', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const handle = await sealFor(keyring);
    for (const other of [
      { ...user, userID: 'user_2' },
      { ...user, appID: 'app_2' }
    ]) {
      expect(await acceptHandle(keyring, handle, other)).toEqual({
        ok: false,
        error: 'wrong_key_or_tampered'
      });
    }
  });

  it('refuses a handle sealed to another app key', async () => {
    const handle = await sealFor(await loadAppKeyring(generateShareSecret()));
    const keyring = await loadAppKeyring(generateShareSecret());
    expect(await acceptHandle(keyring, handle, user)).toEqual({ ok: false, error: 'unknown_key' });
  });

  it('refuses every handle with one character changed', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const handle = await sealFor(keyring);
    for (let position = 0; position < handle.length; position += 37) {
      const changed = handle[position] === 'A' ? 'B' : 'A';
      const tampered = `${handle.slice(0, position)}${changed}${handle.slice(position + 1)}`;
      expect((await acceptHandle(keyring, tampered, user)).ok).toBe(false);
    }
  });

  it('calls junk malformed', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const handle = await sealFor(keyring);
    for (const junk of ['', 'fiducy_handle_', 'kh_abc.def', `${handle}AAAA`, `${handle}!`]) {
      expect(await acceptHandle(keyring, junk, user)).toEqual({ ok: false, error: 'malformed' });
    }
  });
});

describe('opening a stored share', () => {
  it('fails for another user, so rows cannot be swapped in the database', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const { storedShare } = unwrap(await acceptHandle(keyring, await sealFor(keyring), user));
    const opened = await openStoredShare(keyring, storedShare, { ...user, userID: 'user_2' });
    expect(opened).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
  });

  it('fails for whoever has the database but not the share secret', async () => {
    const keyring = await loadAppKeyring(generateShareSecret());
    const { storedShare } = unwrap(await acceptHandle(keyring, await sealFor(keyring), user));
    const thief = await loadAppKeyring(generateShareSecret());
    const thiefWithKeyID = {
      ...thief,
      current: { ...thief.current, id: keyring.current.id }
    };
    expect(await openStoredShare(thief, storedShare, user)).toEqual({
      ok: false,
      error: 'unknown_key'
    });
    expect(await openStoredShare(thiefWithKeyID, storedShare, user)).toEqual({
      ok: false,
      error: 'wrong_key_or_tampered'
    });
  });
});

describe('changing the share secret', () => {
  it('moves a stored share to the new secret, after which the old one is not needed', async () => {
    const oldSecret = generateShareSecret();
    const newSecret = generateShareSecret();
    const appShare = randomBytes(32);
    const oldKeyring = await loadAppKeyring(oldSecret);
    const handle = await sealFor(oldKeyring, appShare);
    const { storedShare } = unwrap(await acceptHandle(oldKeyring, handle, user));

    const during = await loadAppKeyring(newSecret, [oldSecret]);
    expect(unwrap(await openStoredShare(during, storedShare, user)).appShare).toEqual(appShare);
    const rotated = unwrap(await rotateStoredShare(during, storedShare, user));

    const after = await loadAppKeyring(newSecret);
    expect(unwrap(await openStoredShare(after, rotated, user)).appShare).toEqual(appShare);
    expect((await openStoredShare(after, storedShare, user)).ok).toBe(false);
  });

  it('refuses a badly formed secret without repeating it', async () => {
    const badSecret = 'fiducy_share_secret_tooshort';
    const error = await loadAppKeyring(badSecret).catch((reason: Error) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('tooshort');
  });
});
