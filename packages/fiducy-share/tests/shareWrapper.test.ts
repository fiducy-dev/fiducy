import { afterAll, afterEach, describe, expect } from 'bun:test';
import { it } from 'bun:test';

import { createKMSShareWrapper, createLocalShareWrapper, openRecord } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { startFakeKMS } from './fakeKMS.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap } from './testVault.ts';

const KEY_ARN = 'arn:aws:kms:us-east-1:111111111111:key/test';
const context = { appID: 'app_1', userID: 'user_1', recordID: 'record_1' };
const otherRecord = { ...context, recordID: 'record_2' };
const otherApp = { ...context, appID: 'app_2' };

const kms = startFakeKMS();
afterEach(() => kms.failNext(null));
afterAll(() => kms.stop());

const wrappers = {
  KMS: createKMSShareWrapper(kms.client, KEY_ARN),
  'a local master key': createLocalShareWrapper(generateRandomBytes(32))
};

for (const [name, shareWrapper] of Object.entries(wrappers)) {
  describe(`Fiducy's share under ${name}`, () => {
    it('comes back for its own record only', async () => {
      const fiducyShare = generateRandomBytes(32);
      const wrappedFiducyShare = await shareWrapper.wrap(context, fiducyShare);
      expect(unwrap(await shareWrapper.unwrap(context, wrappedFiducyShare))).toEqual(fiducyShare);
      for (const other of [otherRecord, otherApp]) {
        const moved = await shareWrapper.unwrap(other, wrappedFiducyShare);
        expect(moved).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
      }
    });
  });
}

describe('KMS', () => {
  it('opens a whole record', async () => {
    const vault = createTestVault({ shareWrapper: wrappers.KMS });
    const added = await addFirstKey(vault);
    expect(unwrap(await openRecord(vault, added.context, added)).apiKey).toBe(API_KEY);
  });

  it('is never sent a user ID', async () => {
    kms.requests.length = 0;
    const wrappedFiducyShare = await wrappers.KMS.wrap(context, generateRandomBytes(32));
    await wrappers.KMS.unwrap(context, wrappedFiducyShare);
    expect(kms.requests.map(({ action }) => action)).toEqual(['Encrypt', 'Decrypt']);
    expect(JSON.stringify(kms.requests)).not.toContain(context.userID);
  });

  const failures = [
    { status: 400, name: 'AccessDeniedException', error: 'kms_refused' },
    { status: 400, name: 'ThrottlingException', error: 'kms_unavailable' },
    { status: 500, name: 'KMSInternalException', error: 'kms_unavailable' },
    { status: 400, name: 'InvalidCiphertextException', error: 'wrong_key_or_tampered' }
  ];
  for (const { error, ...failure } of failures) {
    it(`reports ${failure.name} as ${error}`, async () => {
      const wrappedFiducyShare = await wrappers.KMS.wrap(context, generateRandomBytes(32));
      kms.failNext(failure);
      const unwrapped = await wrappers.KMS.unwrap(context, wrappedFiducyShare);
      expect(unwrapped).toEqual({ ok: false, error } as typeof unwrapped);
    });
  }
});
