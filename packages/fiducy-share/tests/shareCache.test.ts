import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';

import { createCachingShareSource, createLocalShareSource, deleteRecord, openRecord } from '../src';
import type { ShareSource } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { API_KEY, addFirstKey, createTestVault, unwrap } from './testVault.ts';

const MINUTE = 60 * 1000;
const context = { appId: 'app_1', userId: 'user_1', recordId: 'record_1' };

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

function createCountingSource() {
  const localSource = createLocalShareSource(generateRandomBytes(32));
  const unwrapped: Uint8Array[] = [];
  const source: ShareSource = {
    generate: localSource.generate,
    unwrap: async (...input) => {
      const result = await localSource.unwrap(...input);
      unwrapped.push(result.ok ? result.value : new Uint8Array());
      return result;
    }
  };
  return { source, unwrapped };
}

describe('keeping shares in memory', () => {
  it('asks once in five minutes, although every caller wipes its share', async () => {
    const { source, unwrapped } = createCountingSource();
    const shareSource = createCachingShareSource(source);
    const { fiducyShare, wrappedFiducyShare } = await source.generate(context);
    const expected = fiducyShare.slice();
    const askAndWipe = async () => {
      const share = unwrap(await shareSource.unwrap(context, wrappedFiducyShare));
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
    const { source, unwrapped } = createCountingSource();
    const shareSource = createCachingShareSource(source);
    const { wrappedFiducyShare } = await source.generate(context);
    await shareSource.unwrap(context, wrappedFiducyShare);
    for (const other of [{ recordId: 'record_2' }, { appId: 'app_2' }, { userId: 'user_2' }]) {
      await shareSource.unwrap({ ...context, ...other }, wrappedFiducyShare);
    }
    expect(unwrapped).toHaveLength(4);
  });

  it('does not remember a failure', async () => {
    const { source, unwrapped } = createCountingSource();
    const shareSource = createCachingShareSource(source);
    expect((await shareSource.unwrap(context, 'broken')).ok).toBe(false);
    await shareSource.unwrap(context, 'broken');
    expect(unwrapped).toHaveLength(2);
  });

  it('drops the oldest share when it is full', async () => {
    const { source, unwrapped } = createCountingSource();
    const shareSource = createCachingShareSource(source, 1);
    const first = await source.generate(context);
    const second = await source.generate(context);
    for (const { wrappedFiducyShare } of [first, second, first]) {
      await shareSource.unwrap(context, wrappedFiducyShare);
    }
    expect(unwrapped).toHaveLength(3);
  });

  it('stops a deleted key at once', async () => {
    const shareSource = createCachingShareSource(createCountingSource().source);
    const vault = createTestVault({ shareSource });
    const { appShare, userShare, context: added } = await addFirstKey(vault);
    const open = () =>
      openRecord(vault, added, { appShare: appShare.slice(), userShare: userShare.slice() });
    expect(unwrap(await open()).apiKey).toBe(API_KEY);
    await deleteRecord(vault, added);
    expect(await open()).toEqual({ ok: false, error: 'no_record' });
  });
});
