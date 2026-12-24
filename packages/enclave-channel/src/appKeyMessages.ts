import type { Bytes } from '@fiducy/core';

import { hashBytes } from './encoding.ts';
import type { AppKeyTestName, SealedMessageBinding } from './types.ts';

export const APP_KEY_ROUTE = '/app-key';
export const APP_KEY_CHALLENGE_ROUTE = '/app-key/challenge';

const FINGERPRINT_BYTES = 16;

export async function createKeyFingerprint(publicKey: Bytes): Promise<string> {
  const start = (await hashBytes(publicKey)).slice(0, FINGERPRINT_BYTES);
  const digits = Array.from(start, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return digits.toUpperCase().match(/.{4}/g)?.join(' ') ?? '';
}

export function bindToAppKey(
  name: AppKeyTestName,
  appID: string,
  newKeyFingerprint: string
): SealedMessageBinding {
  return { label: `fiducy app key test: ${name}`, ids: [appID, newKeyFingerprint] };
}
