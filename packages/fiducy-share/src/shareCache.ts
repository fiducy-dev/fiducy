import { succeed } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import type { CachedShare, ShareWrapper } from './types.ts';

const CACHE_MILLISECONDS = 5 * 60 * 1000;
const MAXIMUM_SHARES = 10_000;

export function createCachingShareWrapper(
  shareWrapper: ShareWrapper,
  maximumShares = MAXIMUM_SHARES
): ShareWrapper {
  const cachedShares = new Map<string, CachedShare>();

  const removeShare = (key: string) => {
    const cached = cachedShares.get(key);
    clearTimeout(cached?.timer);
    cached?.share.fill(0);
    cachedShares.delete(key);
  };

  return {
    wrap: shareWrapper.wrap,
    unwrap: async (context, wrapped) => {
      const { appID, userID, recordID } = context;
      const key = JSON.stringify([appID, userID, recordID, wrapped]);
      const cached = cachedShares.get(key);
      if (cached) return succeed(cached.share.slice());

      const unwrapped = await shareWrapper.unwrap(context, wrapped);
      if (!unwrapped.ok) return unwrapped;
      removeShare(key);
      const oldestKey = cachedShares.keys().next().value;
      if (cachedShares.size >= maximumShares && oldestKey !== undefined) removeShare(oldestKey);
      const timer = setTimeout(() => removeShare(key), CACHE_MILLISECONDS);
      cachedShares.set(key, { share: unwrapped.value.slice(), timer });
      return unwrapped;
    }
  };
}
