import { describe, expect, it } from 'bun:test';

import { wrap } from 'node:module';
import {
  derivePrfKey,
  generateWrappingKey,
  unwrapUserShare,
  unwrapWrappingKey,
  wrapUserShare,
  wrapWrappingKey
} from '../src';
import type { UserShareContext } from '../src';

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}
const context: UserShareContext = { appID: 'app-1', userID: 'user_1', recordID: 'record_1' };

describe('wrapping the wrapping key under a passkey', () => {
  it('unwraps with a key derived again from the same PRF output and credential ID', async () => {
    const prfOutput = randomBytes(32);
    const credentialID = randomBytes(16);
    const wrappingKey = generateWrappingKey();

    const wrapped = await wrapWrappingKey(await derivePrfKey(prfOutput, credentialID), wrappingKey);
    const prfKeyAgain = await derivePrfKey(prfOutput, credentialID);

    expect(await unwrapWrappingKey(prfKeyAgain, wrapped)).toEqual({
      ok: true,
      value: wrappingKey
    });
  });

  it('fails with a different passkey', async () => {
    const credentialID = randomBytes(16);
    const wrapped = await wrapWrappingKey(
      await derivePrfKey(randomBytes(32), credentialID),
      generateWrappingKey()
    );
    const otherPrfKey = await derivePrfKey(randomBytes(32), credentialID);

    expect(await unwrapWrappingKey(otherPrfKey, wrapped)).toEqual({
      ok: false,
      error: 'wrong_key_or_tampered'
    });
  });

  it('fails when the same PRF output is paired with another credential ID', async () => {
    const prfOutput = randomBytes(32);
    const credentialID = randomBytes(16);
    const wrappingKey = generateWrappingKey();

    const wrapped = await wrapWrappingKey(
      await derivePrfKey(prfOutput, randomBytes(16)),
      wrappingKey
    );
    const otherPrfKey = await derivePrfKey(prfOutput, randomBytes(16));

    expect((await unwrapWrappingKey(otherPrfKey, wrapped)).ok).toBe(false);
  });

  it('fails when the stored credential ID was changed', async () => {
    const prfKey = await derivePrfKey(randomBytes(32), randomBytes(16));
    const wrapped = await wrapWrappingKey(prfKey, generateWrappingKey());

    const changed = { ...wrapped, credentialID: randomBytes(16) };
    expect((await unwrapWrappingKey(prfKey, changed)).ok).toBe(false);
  });

  describe('wrapping a user share', () => {
    it('unwraps with the same wrapping key and context', async () => {
      const wrappingKey = generateWrappingKey();
      const userShare = randomBytes(32);
      const wrapped = await wrapUserShare(wrappingKey, userShare, context);

      expect(await unwrapUserShare(wrappingKey, wrapped)).toEqual({ ok: true, value: userShare });
    });

    it('fails with another wrapping key', async () => {
      const wrapped = await wrapUserShare(generateWrappingKey(), randomBytes(32), context);

      expect(await unwrapUserShare(generateWrappingKey(), wrapped)).toEqual({
        ok: false,
        error: 'wrong_key_or_tampered'
      });
    });

    it('fails when moved to another app, user or record', async () => {
      const wrappingKey = generateWrappingKey();
      const wrapped = await wrapUserShare(wrappingKey, randomBytes(32), context);

      for (const moved of [
        { ...context, appID: 'app_2' },
        { ...context, userID: 'user_2' },
        { ...context, recordID: 'record_2' }
      ]) {
        expect((await unwrapUserShare(wrappingKey, { ...wrapped, context: moved })).ok).toBe(false);
      }
    });
  });

  it('does not confuse IDs whose letters only shift between fields', async () => {
    const wrappingKey = generateWrappingKey();
    const wrapped = await wrapUserShare(wrappingKey, randomBytes(32), {
      appID: 'ab',
      userID: 'c',
      recordID: 'record_1'
    });
    const shifted = { appID: 'a', userID: 'bc', recordID: 'record_1' };

    expect((await unwrapUserShare(wrappingKey, { ...wrapped, context: shifted })).ok).toBe(false);
  });

  it('fails when one byte of the ciphertext cxhanges', async () => {
    const wrappingKey = generateWrappingKey();
    const wrapped = await wrapUserShare(wrappingKey, randomBytes(32), context);
    const ciphertext = wrapped.wrapped.ciphertext.slice();
    ciphertext[0] = (ciphertext[0] ?? 0) ^ 1;

    const tampered = { ...wrapped, wrapped: { ...wrapped.wrapped, ciphertext } };
    expect(await unwrapUserShare(wrappingKey, tampered)).toEqual({
      ok: false,
      error: 'wrong_key_or_tampered'
    });
  });

  it('uses a new nonce every time', async () => {
    const wrappingKey = generateWrappingKey();
    const userShare = randomBytes(32);
    const first = await wrapUserShare(wrappingKey, userShare, context);
    const second = await wrapUserShare(wrappingKey, userShare, context);

    expect(first.wrapped.nonce).not.toEqual(second.wrapped.nonce);
    expect(first.wrapped.ciphertext).not.toEqual(second.wrapped.nonce);
  });

  describe('rejecting bad input', () => {
    it('refuses an unkown format version', async () => {
      const wrappingKey = generateWrappingKey();
      const wrapped = await wrapUserShare(wrappingKey, randomBytes(32), context);

      const future = { ...wrapped, wrapped: { ...wrapped.wrapped, version: 2 } };
      expect(await unwrapUserShare(wrappingKey, future)).toEqual({
        ok: false,
        error: 'unsupported_version'
      });
    });

    it('refuses a nonce or a ciphertext of the wrong length', async () => {
      const wrappingKey = generateWrappingKey();
      const wrapped = await wrapUserShare(wrappingKey, randomBytes(32), context);

      const shortNonce = {
        ...wrapped,
        wrapped: { ...(await wrapped).wrapped, nonce: randomBytes(8) }
      };
      const shortCipherText = {
        ...wrapped,
        wrapped: { ...wrapped.wrapped, ciphertext: await wrapped.wrapped.ciphertext.slice(1) }
      };
      for (const broken of [shortNonce, shortCipherText]) {
        expect(await unwrapUserShare(wrappingKey, broken)).toEqual({
          ok: false,
          error: 'invalid_length'
        });
      }
    });
  });

  it('throws on secrets of the wrong length', async () => {
    await expect(derivePrfKey(randomBytes(16), randomBytes(16))).rejects.toThrow();
    await expect(derivePrfKey(randomBytes(32), new Uint8Array(0))).rejects.toThrow();
    await expect(wrapUserShare(randomBytes(16), randomBytes(32), context)).rejects.toThrow();
    await expect(wrapUserShare(generateWrappingKey(), randomBytes(16), context)).rejects.toThrow();
  });
});
