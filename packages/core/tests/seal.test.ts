import { describe, expect, it } from 'bun:test';

import { countBytesInBase64URL, flipByteInBase64URL } from '@fiducy/testing';
import { openSecret, sealSecret } from '../src';
import { OTHER_APP_ID, SAMPLE_API_KEY, SAMPLE_APP_ID } from './fixtures';
import { createTestKeyWrapper } from './fixtures';

const keyWrapper = createTestKeyWrapper();

const SHARE_A_BYTE_COUNT = 32;

const FLIP_CASES = [
  { field: 'ciphertext', byteCount: 70, expectedError: 'decryption_failed' },
  { field: 'iv', byteCount: 12, expectedError: 'decryption_failed' },
  { field: 'wrappedShareB', byteCount: 60, expectedError: 'unwrap_failed' }
] as const;

async function sealSampleKey() {
  return sealSecret({ appID: SAMPLE_APP_ID, apiKey: SAMPLE_API_KEY, keyWrapper });
}

function readHandlePrefix(handle: string): string {
  return handle.slice(0, handle.indexOf('.'));
}

function readShareA(handle: string): string {
  return handle.slice(handle.indexOf('.') + 1);
}

describe('sealing and opening an API key', () => {
  it('returns the original key when opened with its handle', async () => {
    const { handle, record } = await sealSampleKey();
    const opened = await openSecret({ appID: SAMPLE_APP_ID, handle, record, keyWrapper });
    expect(opened).toEqual({ ok: true, value: SAMPLE_API_KEY });
  });

  it('issues a handle in the kh_<keyID>.<shareA> format', async () => {
    const { handle, record } = await sealSampleKey();
    expect(handle).toMatch(/^kh_[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    expect(handle.startsWith(`kh_${record.keyID}.`)).toBe(true);
  });

  it('never stores the plaintext key in the record', async () => {
    const { record } = await sealSampleKey();
    const storedText = JSON.stringify(record);
    expect(storedText).not.toContain(SAMPLE_API_KEY);
    expect(storedText).not.toContain(Buffer.from(SAMPLE_API_KEY).toString('base64url'));
  });

  it('gives every sealed key its own key ID, IV and handle', async () => {
    const first = await sealSampleKey();
    const second = await sealSampleKey();
    expect(first.record.keyID).not.toBe(second.record.keyID);
    expect(first.record.iv).not.toBe(second.record.iv);
    expect(first.handle).not.toBe(second.handle);
  });

  it('rejects a handle that belongs to a different key', async () => {
    const first = await sealSampleKey();
    const second = await sealSampleKey();
    const opened = await openSecret({
      appID: SAMPLE_APP_ID,
      handle: second.handle,
      record: first.record,
      keyWrapper
    });
    expect(opened).toEqual({ ok: false, error: 'handle_mismatch' });
  });

  it('rejects a request from another app', async () => {
    const { handle, record } = await sealSampleKey();
    const opened = await openSecret({ appID: OTHER_APP_ID, handle, record, keyWrapper });
    expect(opened).toEqual({ ok: false, error: 'app_mismatch' });
  });

  it('cannot be opened after an attacker reassigns the record to another app', async () => {
    const { handle, record } = await sealSampleKey();
    const movedRecord = { ...record, appID: OTHER_APP_ID };
    const opened = await openSecret({
      appID: OTHER_APP_ID,
      handle,
      record: movedRecord,
      keyWrapper
    });
    expect(opened).toEqual({ ok: false, error: 'unwrap_failed' });
  });

  it('cannot be opened with a different master key', async () => {
    const { handle, record } = await sealSampleKey();
    const otherKeyWrapper = createTestKeyWrapper(9);
    const opened = await openSecret({
      appID: SAMPLE_APP_ID,
      handle,
      record,
      keyWrapper: otherKeyWrapper
    });
    expect(opened).toEqual({ ok: false, error: 'unwrap_failed' });
  });

  it('reports a malformed handle instead of throwing', async () => {
    const { record } = await sealSampleKey();
    const opened = await openSecret({
      appID: SAMPLE_APP_ID,
      handle: 'sk-not-a-handle',
      record,
      keyWrapper
    });
    expect(opened).toEqual({ ok: false, error: 'invalid_handle' });
  });
});

describe('opening a sealed key after one byte is flipped', () => {
  it('seals the key into the field lengths the flip tests walk', async () => {
    const { handle, record } = await sealSampleKey();
    for (const { field, byteCount } of FLIP_CASES) {
      expect(countBytesInBase64URL(record[field])).toBe(byteCount);
    }
    expect(countBytesInBase64URL(readShareA(handle))).toBe(SHARE_A_BYTE_COUNT);
  });

  it('fails for every byte of the ciphertext, the IV and the wrapped share', async () => {
    const { handle, record } = await sealSampleKey();
    for (const { field, byteCount, expectedError } of FLIP_CASES) {
      for (let bytePosition = 0; bytePosition < byteCount; bytePosition += 1) {
        const opened = await openSecret({
          appID: SAMPLE_APP_ID,
          handle,
          record: { ...record, [field]: flipByteInBase64URL(record[field], bytePosition) },
          keyWrapper
        });
        expect(opened).toEqual({ ok: false, error: expectedError });
      }
    }
  });

  it('fails for every byte of share A in the handle', async () => {
    const { handle, record } = await sealSampleKey();
    for (let bytePosition = 0; bytePosition < SHARE_A_BYTE_COUNT; bytePosition += 1) {
      const tamperedShareA = flipByteInBase64URL(readShareA(handle), bytePosition);
      const opened = await openSecret({
        appID: SAMPLE_APP_ID,
        handle: `${readHandlePrefix(handle)}.${tamperedShareA}`,
        record,
        keyWrapper
      });
      expect(opened).toEqual({ ok: false, error: 'decryption_failed' });
    }
  });
});
