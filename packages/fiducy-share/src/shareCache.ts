import { succeed } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import type { ShareSource } from './shareSource.ts';

const CACHE_MILLISECONDS = 5 * 60 * 1000;
const MAXIMUM_SHARES = 10_000;

interface CachedShare {
  share: Bytes;
  timer: ReturnType<typeof setTimeout>;
}

// Keeps each of Fiducy's shares in the enclave's memory for five minutes after KMS unlocked it, so
// a busy key doesn't wait for KMS on every call. Alone it opens nothing: every call still brings
// the other two shares, and still reads the record, so a deleted key stops working at once.
export function createCachingShareSource(
  shareSource: ShareSource,
  maximumShares = MAXIMUM_SHARES
): ShareSource {
  const cachedShares = new Map<string, CachedShare>();

  const removeShare = (key: string) => {
    const cached = cachedShares.get(key);
    clearTimeout(cached?.timer);
    cached?.share.fill(0);
    cachedShares.delete(key);
  };

  return {
    generate: shareSource.generate,
    unwrap: async (context, wrapped) => {
      const { appId, userId, recordId } = context;
      const key = JSON.stringify([appId, userId, recordId, wrapped]);
      const cached = cachedShares.get(key);
      // Always a copy, because whoever asks for a share wipes it after use.
      if (cached) return succeed(cached.share.slice());

      const unwrapped = await shareSource.unwrap(context, wrapped);
      if (!unwrapped.ok) return unwrapped;
      // Two calls at once can both get here, so the first one's copy goes before it is replaced.
      removeShare(key);
      const oldestKey = cachedShares.keys().next().value;
      if (cachedShares.size >= maximumShares && oldestKey !== undefined) removeShare(oldestKey);
      const timer = setTimeout(() => removeShare(key), CACHE_MILLISECONDS);
      cachedShares.set(key, { share: unwrapped.value.slice(), timer });
      return unwrapped;
    }
  };
}
