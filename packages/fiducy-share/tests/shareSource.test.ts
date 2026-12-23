import { afterAll, afterEach, describe, expect, it } from 'bun:test';

import { createKmsShareSource, createLocalShareSource, openRecord } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { startFakeKms } from './fakeKms.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap } from './testVault.ts';

const KEY_ARN = 'arn:aws:kms:us-east-1:111111111111:key/test';
const context = { appId: 'app_1', userId: 'user_1', recordId: 'record_1' };
const otherRecord = { ...context, recordId: 'record_2' };
const otherApp = { ...context, appId: 'app_2' };

const kms = startFakeKms();
afterEach(() => kms.failNext(null));
afterAll(() => kms.stop());

const sources = {
  KMS: createKmsShareSource(kms.client, KEY_ARN),
  'a local master key': createLocalShareSource(generateRandomBytes(32))
};

for (const [name, source] of Object.entries(sources)) {
  describe(`Fiducy's share under ${name}`, () => {
    it('comes back for its own record only', async () => {
      const { fiducyShare, wrappedFiducyShare } = await source.generate(context);
      expect(fiducyShare).toHaveLength(32);
      expect(unwrap(await source.unwrap(context, wrappedFiducyShare))).toEqual(fiducyShare);
      for (const other of [otherRecord, otherApp]) {
        const moved = await source.unwrap(other, wrappedFiducyShare);
        expect(moved).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
      }
    });

    it('is new for every record', async () => {
      const first = await source.generate(context);
      const second = await source.generate(context);
      expect(first.fiducyShare).not.toEqual(second.fiducyShare);
    });
  });
}

describe('KMS', () => {
  it('opens a whole record', async () => {
    const vault = createTestVault({ shareSource: sources.KMS });
    const added = await addFirstKey(vault);
    expect(unwrap(await openRecord(vault, added.context, added)).apiKey).toBe(API_KEY);
  });

  it('is never sent a share or a user ID', async () => {
    kms.requests.length = 0;
    const { wrappedFiducyShare } = await sources.KMS.generate(context);
    await sources.KMS.unwrap(context, wrappedFiducyShare);
    expect(kms.requests.map(({ action }) => action)).toEqual(['GenerateDataKey', 'Decrypt']);
    expect(JSON.stringify(kms.requests)).not.toContain('Plaintext');
    expect(JSON.stringify(kms.requests)).not.toContain(context.userId);
  });

  const failures = [
    { status: 400, name: 'AccessDeniedException', error: 'kms_refused' },
    { status: 400, name: 'ThrottlingException', error: 'kms_unavailable' },
    { status: 500, name: 'KMSInternalException', error: 'kms_unavailable' },
    { status: 400, name: 'InvalidCiphertextException', error: 'wrong_key_or_tampered' }
  ];
  for (const { error, ...failure } of failures) {
    it(`reports ${failure.name} as ${error}`, async () => {
      const { wrappedFiducyShare } = await sources.KMS.generate(context);
      kms.failNext(failure);
      const unwrapped = await sources.KMS.unwrap(context, wrappedFiducyShare);
      expect(unwrapped).toEqual({ ok: false, error } as typeof unwrapped);
    });
  }
});
