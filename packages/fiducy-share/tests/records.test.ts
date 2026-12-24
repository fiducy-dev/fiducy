import { afterEach, describe, expect, it } from 'bun:test';
import { setSystemTime } from 'bun:test';

import { succeed } from '@fiducy/core';

import { createMemoryItemStore, deleteRecord, finishRecord, openRecord } from '../src';
import { startRecord } from '../src';
import type { ShareWrapper } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { SHARE_LENGTH } from '../src/types.ts';
import { recordKey } from '../src/vaultKeys.ts';
import { createTestPasskey } from './testPasskey.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap } from './testVault.ts';
import { user } from './testVault.ts';

const MINUTE = 60 * 1000;

afterEach(() => {
  setSystemTime();
});

function copyShares({ appShare, userShare }: { appShare: Uint8Array; userShare: Uint8Array }) {
  return { appShare: new Uint8Array(appShare), userShare: new Uint8Array(userShare) };
}

describe('opening a record', () => {
  it('gives the API key and its provider when all three shares are there', async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    expect(unwrap(await openRecord(vault, added.context, copyShares(added)))).toEqual({
      provider: 'openai',
      apiKey: API_KEY
    });
  });

  it('fails when either share is another one, or too short', async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    for (const wrong of [generateRandomBytes(32), generateRandomBytes(16)]) {
      for (const name of ['appShare', 'userShare']) {
        const shares = { ...copyShares(added), [name]: wrong.slice() };
        expect(await openRecord(vault, added.context, shares)).toEqual({
          ok: false,
          error: 'wrong_key_or_tampered'
        });
      }
    }
  });

  it("does not open with the user's and the app's shares alone", async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    const emptyShare = new Uint8Array(SHARE_LENGTH);
    const shareWrapper: ShareWrapper = {
      ...vault.shareWrapper,
      unwrap: async () => succeed(emptyShare.slice())
    };
    const opened = await openRecord({ ...vault, shareWrapper }, added.context, copyShares(added));
    expect(opened).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
  });

  it('wipes the shares, also when there is no record', async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    for (const recordID of [added.recordID, 'missing']) {
      const shares = copyShares(added);
      await openRecord(vault, { ...user, recordID }, shares);
      expect([...shares.appShare, ...shares.userShare].every((byte) => byte === 0)).toBe(true);
    }
  });

  it("wipes Fiducy's own share after use", async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    const unwrapped: Uint8Array[] = [];
    const shareWrapper: ShareWrapper = {
      ...vault.shareWrapper,
      unwrap: async (...input) => {
        const result = await vault.shareWrapper.unwrap(...input);
        if (result.ok) unwrapped.push(result.value);
        return result;
      }
    };
    unwrap(await openRecord({ ...vault, shareWrapper }, added.context, copyShares(added)));
    expect(unwrapped).toEqual([new Uint8Array(32)]);
  });

  it('finds nothing for another user or app', async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    for (const other of [{ userID: 'user_2' }, { appID: 'app_2' }]) {
      const context = { ...added.context, ...other };
      const opened = await openRecord(vault, context, copyShares(added));
      expect(opened).toEqual({ ok: false, error: 'no_record' });
    }
  });

  it('refuses a record that was edited or moved to another user', async () => {
    const records = createMemoryItemStore();
    const vault = createTestVault({ records });
    const added = await addFirstKey(vault);
    const stored = JSON.parse((await records.take(recordKey(added.context))) ?? '');

    const edits = [
      { change: { provider: 'attacker' }, error: 'wrong_key_or_tampered' },
      { change: { nonce: 'AAAAAAAAAAAAAAAA' }, error: 'wrong_key_or_tampered' },
      { change: { version: 2 }, error: 'unsupported_version' }
    ];
    for (const { change, error } of edits) {
      await records.create(recordKey(added.context), JSON.stringify({ ...stored, ...change }));
      const opened = await openRecord(vault, added.context, copyShares(added));
      expect(opened).toEqual({ ok: false, error } as typeof opened);
      await records.take(recordKey(added.context));
    }

    const moved = { ...added.context, userID: 'user_2' };
    await records.create(recordKey(moved), JSON.stringify(stored));
    expect((await openRecord(vault, moved, copyShares(added))).ok).toBe(false);
  });

  it('makes new shares for every record', async () => {
    const vault = createTestVault();
    const first = await startRecord(vault, user, 'openai', API_KEY);
    const second = await startRecord(vault, user, 'openai', API_KEY);
    expect(first.appShare).not.toEqual(second.appShare);
    expect(first.userShare).not.toEqual(second.userShare);
  });

  it('stores neither the API key nor a share in readable form', async () => {
    const records = createMemoryItemStore();
    const vault = createTestVault({ records });
    const added = await addFirstKey(vault);
    const stored = (await records.read(recordKey(added.context))) ?? '';
    expect(stored).not.toContain(API_KEY);
    for (const secret of [Buffer.from(API_KEY), added.appShare, added.userShare]) {
      expect(stored).not.toContain(Buffer.from(secret).toString('base64url'));
    }
  });
});

describe('adding a record', () => {
  it('cannot be used before the window finishes', async () => {
    const vault = createTestVault();
    const started = await startRecord(vault, user, 'openai', API_KEY);
    const context = { ...user, recordID: started.recordID };
    expect(await openRecord(vault, context, started)).toEqual({ ok: false, error: 'no_record' });
  });

  it('expires when the window never finishes', async () => {
    const vault = createTestVault();
    const { recordID } = await startRecord(vault, user, 'openai', API_KEY);
    const { passkey } = await createTestPasskey();
    const input = {
      context: { ...user, recordID },
      wrappedUserShare: 'wrapped-share',
      firstMethods: [{ kind: 'passkey' as const, passkey, wrappedWrappingKey: 'wrapped-key' }]
    };
    setSystemTime(new Date(Date.now() + 16 * MINUTE));
    expect(await finishRecord(vault, input)).toEqual({ ok: false, error: 'record_not_pending' });
  });

  it('refuses to finish for another user, or twice', async () => {
    const vault = createTestVault();
    const { recordID } = await startRecord(vault, user, 'openai', API_KEY);
    const { passkey } = await createTestPasskey();
    const firstMethods = [{ kind: 'passkey' as const, passkey, wrappedWrappingKey: 'wrapped-key' }];
    const input = { wrappedUserShare: 'wrapped-share', firstMethods };

    const otherContext = { ...user, userID: 'user_2', recordID };
    const notPending = { ok: false, error: 'record_not_pending' } as const;
    expect(await finishRecord(vault, { ...input, context: otherContext })).toEqual(notPending);

    const context = { ...user, recordID };
    unwrap(await finishRecord(vault, { ...input, context }));
    const again = { ...input, context, firstMethods: [] };
    expect(await finishRecord(vault, again)).toEqual(notPending);
  });

  it('adds a second API key without a new passkey', async () => {
    const vault = createTestVault();
    await addFirstKey(vault);
    const second = await startRecord(vault, user, 'anthropic', 'sk-second');
    const context = { ...user, recordID: second.recordID };
    const input = { context, wrappedUserShare: 'second-share', firstMethods: [] };
    unwrap(await finishRecord(vault, input));
    expect(unwrap(await openRecord(vault, context, second)).apiKey).toBe('sk-second');
  });

  it('never lets a session add its own passkey to somebody who has one', async () => {
    const vault = createTestVault();
    await addFirstKey(vault);
    const { recordID } = await startRecord(vault, user, 'openai', 'sk-attacker');
    const { passkey } = await createTestPasskey();
    const input = {
      context: { ...user, recordID },
      wrappedUserShare: 'attacker-share',
      firstMethods: [{ kind: 'passkey' as const, passkey, wrappedWrappingKey: 'attacker-key' }]
    };
    expect(await finishRecord(vault, input)).toEqual({ ok: false, error: 'method_exists' });
    unwrap(await finishRecord(vault, { ...input, firstMethods: [] }));
  });

  it('keeps one passkey when two windows finish at the same moment', async () => {
    const vault = createTestVault();
    const attempts = await Promise.all(
      ['first', 'second'].map(async (name) => {
        const { recordID } = await startRecord(vault, user, 'openai', API_KEY);
        const { passkey } = await createTestPasskey();
        return {
          context: { ...user, recordID },
          wrappedUserShare: name,
          firstMethods: [{ kind: 'passkey' as const, passkey, wrappedWrappingKey: name }]
        };
      })
    );
    const results = await Promise.all(attempts.map((input) => finishRecord(vault, input)));
    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  });

  it('asks for a passkey when the user has none', async () => {
    const vault = createTestVault();
    const { recordID } = await startRecord(vault, user, 'openai', API_KEY);
    const context = { ...user, recordID };
    const input = { context, wrappedUserShare: 'share', firstMethods: [] };
    expect(await finishRecord(vault, input)).toEqual({ ok: false, error: 'method_missing' });
  });
});

describe('deleting a record', () => {
  it('stops the key from working', async () => {
    const vault = createTestVault();
    const added = await addFirstKey(vault);
    expect(await deleteRecord(vault, { ...added.context, userID: 'user_2' })).toBe(false);
    expect(await deleteRecord(vault, added.context)).toBe(true);
    expect(await deleteRecord(vault, added.context)).toBe(false);
    const opened = await openRecord(vault, added.context, copyShares(added));
    expect(opened).toEqual({ ok: false, error: 'no_record' });
  });
});
