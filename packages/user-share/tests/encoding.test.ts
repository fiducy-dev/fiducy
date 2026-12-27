import { describe, expect, it } from 'bun:test';

import {
  WRAPPING_KEY_LENGTH,
  decodeBase64URL,
  decodeWrappedSecret,
  encodeBase64URL,
  encodeWrappedSecret,
  generateWrappingKey,
  unwrapUserShare,
  wrapUserShare
} from '../src';
import type { UserShareContext } from '../src';

const context: UserShareContext = { appID: 'app_1', userID: 'user_1', recordID: 'record_1' };

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function storeUserShare() {
  const wrappingKey = generateWrappingKey();
  const userShare = randomBytes(32);
  const { wrapped } = await wrapUserShare(wrappingKey, userShare, context);
  return { wrappingKey, userShare, stored: encodeWrappedSecret(wrapped) };
}

async function openStored(wrappingKey: Uint8Array<ArrayBuffer>, stored: string) {
  const wrapped = decodeWrappedSecret(stored);
  if (!wrapped) return 'malformed';
  const result = await unwrapUserShare(wrappingKey, { context, wrapped });
  return result.ok ? result.value : result.error;
}

describe('base64url', () => {
  it('gives back the same bytes for every length and every byte value', () => {
    const allBytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    for (const bytes of [allBytes, ...[0, 1, 2, 3, 61].map(randomBytes)]) {
      expect(decodeBase64URL(encodeBase64URL(bytes))).toEqual(bytes);
    }
  });

  it('wites the same text as Node does', () => {
    const bytes = new Uint8Array([251, 255, 254, 0]);
    expect(encodeBase64URL(bytes)).toBe('-__-AA');
    expect(encodeBase64URL(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
  });

  it('refuses text that is not base64url', () => {
    for (const text of ['+/+/', 'AAA=', 'AA AA', 'héllo', 'A']) {
      expect(decodeBase64URL(text)).toBeNull();
    }
  });
});

describe('storing a wrapped secret as text', () => {
  it('still opens after a trip through storage', async () => {
    const { wrappingKey, userShare, stored } = await storeUserShare();
    expect(await openStored(wrappingKey, stored)).toEqual(userShare);
  });

  it('refuses an unknown version', async () => {
    const { wrappingKey, stored } = await storeUserShare();
    const bytes = decodeBase64URL(stored) ?? new Uint8Array();
    bytes[0] = 2;
    expect(await openStored(wrappingKey, encodeBase64URL(bytes))).toBe('unsupported_version');
  });

  it('refuses text that was cut short or made longer', async () => {
    const { wrappingKey, stored } = await storeUserShare();
    const bytes = decodeBase64URL(stored) ?? new Uint8Array();
    const longer = new Uint8Array([...bytes, 0]);
    for (const changed of [bytes.slice(0, -1), bytes.slice(0, 5), longer]) {
      expect(await openStored(wrappingKey, encodeBase64URL(changed))).toBe('invalid_length');
    }
  });

  it('refuses empty or broken text', () => {
    expect(decodeWrappedSecret('')).toBeNull();
    expect(decodeWrappedSecret('not base64url!')).toBeNull();
  });
});
