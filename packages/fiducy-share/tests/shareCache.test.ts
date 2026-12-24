import { afterEach, beforeEach, describe, expect } from 'bun:test';
import { it, jest } from 'bun:test';

import { createCachingShareWrapper, createLocalShareWrapper, deleteRecord } from '../src';
import { openRecord } from '../src';
import type { ShareWrapper } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap } from './testVault.ts';

const MINUTE = 60 * 1000;
const context = { appID: 'app_1', userID: 'user_1', recordID: 'record_1' };

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function createCountingWrapper() {
  const localWrapper = createLocalShareWrapper(generateRandomBytes(32));
  const unwrapped: Uint8Array[] = [];
  const countingWrapper: ShareWrapper = {
    wrap: localWrapper.wrap,
    unwrap: async (...input) => {
      const result = await localWrapper.unwrap(...input);
      unwrapped.push(result.ok ? result.value : new Uint8Array());
      return result;
    }
  };
  return { countingWrapper, unwrapped };
}

describe('keeping shares in memory', () => {
  it('asks once in five minutes, although every caller wipes its share', async () => {
    const { countingWrapper, unwrapped } = createCountingWrapper();
    const shareWrapper = createCachingShareWrapper(countingWrapper);
    const expected = generateRandomBytes(32);
    const wrappedFiducyShare = await countingWrapper.wrap(context, expected);
    const askAndWipe = async () => {
      const share = unwrap(await shareWrapper.unwrap(context, wrappedFiducyShare));
      expect(share).toEqual(expected);
      share.fill(0);
    };

    await askAndWipe();
    await askAndWipe();
    jest.advanceTimersByTime(5 * MINUTE - 1);
    await askAndWipe();
    expect(unwrapped).toHaveLength(1);
    jest.advanceTimersByTime(1);
    await askAndWipe();
    expect(unwrapped).toHaveLength(2);
  });

  it('never answers for another record, app or user', async () => {
    const { countingWrapper, unwrapped } = createCountingWrapper();
    const shareWrapper = createCachingShareWrapper(countingWrapper);
    const wrappedFiducyShare = await countingWrapper.wrap(context, generateRandomBytes(32));
    await shareWrapper.unwrap(context, wrappedFiducyShare);
    for (const other of [{ recordID: 'record_2' }, { appID: 'app_2' }, { userID: 'user_2' }]) {
      await shareWrapper.unwrap({ ...context, ...other }, wrappedFiducyShare);
    }
    expect(unwrapped).toHaveLength(4);
  });

  it('does not remember a failure', async () => {
    const { countingWrapper, unwrapped } = createCountingWrapper();
    const shareWrapper = createCachingShareWrapper(countingWrapper);
    expect((await shareWrapper.unwrap(context, 'broken')).ok).toBe(false);
    await shareWrapper.unwrap(context, 'broken');
    expect(unwrapped).toHaveLength(2);
  });

  it('drops the oldest share when it is full', async () => {
    const { countingWrapper, unwrapped } = createCountingWrapper();
    const shareWrapper = createCachingShareWrapper(countingWrapper, 1);
    const first = await countingWrapper.wrap(context, generateRandomBytes(32));
    const second = await countingWrapper.wrap(context, generateRandomBytes(32));
    for (const wrappedFiducyShare of [first, second, first]) {
      await shareWrapper.unwrap(context, wrappedFiducyShare);
    }
    expect(unwrapped).toHaveLength(3);
  });

  it('stops a deleted key at once', async () => {
    const shareWrapper = createCachingShareWrapper(createCountingWrapper().countingWrapper);
    const vault = createTestVault({ shareWrapper });
    const { appShare, userShare, context: added } = await addFirstKey(vault);
    const open = () =>
      openRecord(vault, added, { appShare: appShare.slice(), userShare: userShare.slice() });
    expect(unwrap(await open()).apiKey).toBe(API_KEY);
    await deleteRecord(vault, added);
    expect(await open()).toEqual({ ok: false, error: 'no_record' });
  });
});
