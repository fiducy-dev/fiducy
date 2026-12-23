import type { Bytes } from '@fiducy/core';

import { SHARE_LENGTH } from './types.ts';
import type { DataKeyShares } from './types.ts';

export function combineShares({ appShare, fiducyShare, userShare }: DataKeyShares): Bytes {
  return xorThree(appShare, fiducyShare, userShare);
}

export function computeUserShare(dataKey: Bytes, appShare: Bytes, fiducyShare: Bytes): Bytes {
  return xorThree(dataKey, appShare, fiducyShare);
}

function xorThree(first: Bytes, second: Bytes, third: Bytes): Bytes {
  if ([first, second, third].some((bytes) => bytes.length !== SHARE_LENGTH)) {
    throw new Error(`Every share must be ${SHARE_LENGTH} bytes`);
  }
  return first.map((byte, index) => byte ^ (second[index] ?? 0) ^ (third[index] ?? 0));
}
