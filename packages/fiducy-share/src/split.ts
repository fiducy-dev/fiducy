import type { Bytes } from '@fiducy/core';

import { SHARE_LENGTH } from './types.ts';

export interface DataKeyShares {
  appShare: Bytes;
  fiducyShare: Bytes;
  userShare: Bytes;
}

// All three shares XORed together give the data key. Any two look like random bytes.
export function combineShares({ appShare, fiducyShare, userShare }: DataKeyShares): Bytes {
  return xorThree(appShare, fiducyShare, userShare);
}

// The last share is whatever turns the other two into the data key.
export function computeUserShare(dataKey: Bytes, appShare: Bytes, fiducyShare: Bytes): Bytes {
  return xorThree(dataKey, appShare, fiducyShare);
}

function xorThree(first: Bytes, second: Bytes, third: Bytes): Bytes {
  // A short share would leave part of the data key unprotected.
  if ([first, second, third].some((bytes) => bytes.length !== SHARE_LENGTH)) {
    throw new Error(`Every share must be ${SHARE_LENGTH} bytes`);
  }
  return first.map((byte, index) => byte ^ (second[index] ?? 0) ^ (third[index] ?? 0));
}
