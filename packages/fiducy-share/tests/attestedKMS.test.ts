import { afterEach, describe, expect, it } from 'bun:test';

import type { Bytes } from '@fiducy/core';

import { createAttestedKMSClient, createKMSShareWrapper } from '../src';
import { readRecipientEnvelope } from '../src/cms.ts';
import { createEnvelope, startAttestedKMS } from './testAttestedKMS.ts';

const CONTEXT = { appID: 'app_1', userID: 'user_1', recordID: 'record_1' };

let kms: Awaited<ReturnType<typeof startAttestedKMS>>;

afterEach(() => kms.stop());

async function createWrapper(keyExchanges: string) {
  kms = await startAttestedKMS(keyExchanges);
  const attest = async (publicKey: Bytes) => publicKey;
  const client = await createAttestedKMSClient({ ...kms.connection, attest });
  return createKMSShareWrapper(client, 'key');
}

function createShare(): Bytes {
  return crypto.getRandomValues(new Uint8Array(32));
}

describe('a direct connection from the enclave to KMS', () => {
  it('unlocks a share that KMS encrypted for this enclave only', async () => {
    const shareWrapper = await createWrapper('X25519MLKEM768');
    const share = createShare();
    const wrapped = await shareWrapper.wrap(CONTEXT, share);
    expect(await shareWrapper.unwrap(CONTEXT, wrapped)).toEqual({ ok: true, value: share });
    expect(kms.requests[1]?.Recipient).toMatchObject({
      KeyEncryptionAlgorithm: 'RSAES_OAEP_SHA_256'
    });
  });

  it('sends nothing when KMS does not offer the quantum-safe key exchange', async () => {
    const shareWrapper = await createWrapper('X25519');
    await expect(shareWrapper.wrap(CONTEXT, createShare())).rejects.toThrow();
    const unwrapped = await shareWrapper.unwrap(CONTEXT, 'AAAA');
    expect(unwrapped).toEqual({ ok: false, error: 'kms_unavailable' });
    expect(kms.requests).toEqual([]);
  });

  it('picks the quantum-safe key exchange when KMS prefers the old one', async () => {
    const shareWrapper = await createWrapper('X25519:X25519MLKEM768');
    expect(await shareWrapper.wrap(CONTEXT, createShare())).toBeString();
  });

  it('refuses a share that KMS did not encrypt for the enclave', async () => {
    const shareWrapper = await createWrapper('X25519MLKEM768');
    const wrapped = await shareWrapper.wrap(CONTEXT, createShare());
    kms.answerPlain();
    const unwrapped = await shareWrapper.unwrap(CONTEXT, wrapped);
    expect(unwrapped).toEqual({ ok: false, error: 'kms_unavailable' });
  });
});

describe('the envelope around an answer from KMS', () => {
  async function createEnvelopes() {
    kms = await startAttestedKMS('X25519MLKEM768');
    const algorithm = { name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048 };
    const publicExponent = new Uint8Array([1, 0, 1]);
    const { publicKey } = await crypto.subtle.generateKey({ ...algorithm, publicExponent }, true, [
      'encrypt',
      'decrypt'
    ]);
    const encoded = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey));
    return Promise.all(
      [true, false].map((isStreamed) =>
        createEnvelope(kms.folder, encoded, createShare(), isStreamed)
      )
    );
  }

  it('reads both ways to write lengths', async () => {
    const [streamed, fixed] = await createEnvelopes();
    expect(streamed?.[1]).toBe(0x80);
    expect(fixed?.[1]).not.toBe(0x80);
    for (const envelope of [streamed, fixed]) {
      const read = readRecipientEnvelope(envelope ?? new Uint8Array());
      expect(read?.encryptedKey.length).toBe(256);
      expect(read?.initializationVector.length).toBe(16);
      expect(read?.ciphertext.length).toBe(48);
    }
  });

  it('refuses an envelope that is cut off anywhere or has extra bytes', async () => {
    for (const envelope of await createEnvelopes()) {
      for (let length = 0; length < envelope.length; length += 1) {
        expect(readRecipientEnvelope(envelope.slice(0, length))).toBeNull();
      }
      expect(readRecipientEnvelope(new Uint8Array([...envelope, 0]))).toBeNull();
    }
  });
});
