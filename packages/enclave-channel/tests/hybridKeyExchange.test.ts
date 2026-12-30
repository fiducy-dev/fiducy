import { afterEach, describe, expect, it, spyOn } from 'bun:test';

import { XWing } from '@hpke/hybridkem-x-wing';

import { createKeyPairFromSeed, encodeText, generateRandomBytes } from '../src';
import { openSealedBytes, sealToPublicKey } from '../src';
import { createHybridKeyExchange } from '../src/hybridKeyExchange.ts';
import vectors from './xWingVectors.json';

const ML_KEM_CIPHERTEXT_LENGTH = 1088;
const ASSOCIATED_DATA = encodeText('test');
const SECRET = encodeText('a secret');
const REFUSED = { ok: false, error: 'wrong_key_or_tampered' } as const;

const library = new XWing();

afterEach(() => {
  spyOn(crypto.subtle, 'importKey').mockRestore();
});

async function decapsulateVector(vector: (typeof vectors)[number]) {
  const keyExchange = createHybridKeyExchange();
  const decapsulateInLibrary = spyOn(XWing.prototype, 'serializePrivateKey');
  const seed = Uint8Array.fromHex(vector.seed);
  const { privateKey, publicKey } = await keyExchange.generateKeyPairDerand(seed);
  const enc = Uint8Array.fromHex(vector.encapsulatedKey).buffer;
  const secrets = [
    await keyExchange.decap({ recipientKey: privateKey, enc }),
    await keyExchange.decap({ recipientKey: privateKey, enc })
  ];
  const seedReads = decapsulateInLibrary.mock.calls.length;
  decapsulateInLibrary.mockRestore();
  const serialized = new Uint8Array(await keyExchange.serializePublicKey(publicKey));
  return {
    publicKey: serialized.toHex(),
    secrets: secrets.map((secret) => new Uint8Array(secret).toHex()),
    seedReads
  };
}

describe('the hybrid key exchange', () => {
  it('gives the secrets of the published test vectors, and expands the key once', async () => {
    for (const vector of vectors) {
      const { publicKey, sharedSecret } = vector;
      const secrets = [sharedSecret, sharedSecret];
      expect(await decapsulateVector(vector)).toEqual({ publicKey, secrets, seedReads: 1 });
    }
  });

  it('uses the library where the runtime has no ML-KEM', async () => {
    const { importKey } = crypto.subtle;
    const importWithoutMLKEM = (...input: Parameters<typeof importKey>) => {
      if (String(input[0]) === 'raw-seed') throw new TypeError('Unknown format');
      return importKey.apply(crypto.subtle, input);
    };
    spyOn(crypto.subtle, 'importKey').mockImplementation(importWithoutMLKEM as typeof importKey);
    for (const vector of vectors) {
      const { publicKey, sharedSecret } = vector;
      const secrets = [sharedSecret, sharedSecret];
      expect(await decapsulateVector(vector)).toEqual({ publicKey, secrets, seedReads: 3 });
    }
  });

  it('agrees with the library on random keys and on changed messages', async () => {
    const keyExchange = createHybridKeyExchange();
    for (let round = 0; round < 25; round += 1) {
      const pair = await library.generateKeyPairDerand(generateRandomBytes(32));
      const { enc } = await library.encap({ recipientPublicKey: pair.publicKey });
      const changed = new Uint8Array(enc.slice(0));
      changed[round] = (changed[round] ?? 0) ^ 1;
      for (const encapsulatedKey of [enc, changed.buffer]) {
        const input = { recipientKey: pair.privateKey, enc: encapsulatedKey };
        const [ours, theirs] = [await keyExchange.decap(input), await library.decap(input)];
        expect(new Uint8Array(ours).toHex()).toBe(new Uint8Array(theirs).toHex());
      }
    }
  });
});

describe('opening a sealed message', () => {
  it('opens what was sealed', async () => {
    const { publicKey, privateKey } = await createKeyPairFromSeed(generateRandomBytes(32));
    const sealed = await sealToPublicKey(publicKey, SECRET, ASSOCIATED_DATA);
    const opened = await openSealedBytes(privateKey, sealed, ASSOCIATED_DATA);
    expect(opened).toEqual({ ok: true, value: SECRET });
  });

  it('refuses a changed, cut or longer message, and another key', async () => {
    const { publicKey, privateKey } = await createKeyPairFromSeed(generateRandomBytes(32));
    const other = await createKeyPairFromSeed(generateRandomBytes(32));
    const sealed = await sealToPublicKey(publicKey, SECRET, ASSOCIATED_DATA);
    const { encapsulatedKey } = sealed;
    const change = (index: number) =>
      encapsulatedKey.map((byte, position) => (position === index ? byte ^ 1 : byte));
    const weakPublicKey = encapsulatedKey.slice().fill(0, ML_KEM_CIPHERTEXT_LENGTH);
    const wrongKeys = [
      change(0),
      change(ML_KEM_CIPHERTEXT_LENGTH),
      weakPublicKey,
      encapsulatedKey.slice(1),
      new Uint8Array([...encapsulatedKey, 0]),
      new Uint8Array()
    ];
    for (const wrongKey of wrongKeys) {
      const changed = { ...sealed, encapsulatedKey: wrongKey };
      expect(await openSealedBytes(privateKey, changed, ASSOCIATED_DATA)).toEqual(REFUSED);
    }
    expect(await openSealedBytes(other.privateKey, sealed, ASSOCIATED_DATA)).toEqual(REFUSED);
  });

  it('gets no shared secret from a weak public key', async () => {
    const keyExchange = createHybridKeyExchange();
    const pair = await library.generateKeyPairDerand(generateRandomBytes(32));
    const { enc } = await library.encap({ recipientPublicKey: pair.publicKey });
    for (const firstByte of [0, 1]) {
      const weak = new Uint8Array(enc.slice(0)).fill(0, ML_KEM_CIPHERTEXT_LENGTH);
      weak[ML_KEM_CIPHERTEXT_LENGTH] = firstByte;
      const input = { recipientKey: pair.privateKey, enc: weak.buffer };
      await expect(keyExchange.decap(input)).rejects.toThrow();
    }
  });
});
