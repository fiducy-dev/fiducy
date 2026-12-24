import type { Bytes } from '@fiducy/core';
import {
  KEY_PAIR_SEED_LENGTH,
  areBytesEqual,
  createKeyPairFromSeed
} from '@fiducy/enclave-channel';
import { decodeBase64URL, encodeBase64URL, encodeText } from '@fiducy/enclave-channel';

import type { AppKey, AppKeyring } from './types.ts';

const SHARE_SECRET_LENGTH = 32;
const SHARE_SECRET_PREFIX = 'fiducy_share_secret_';
const KEY_PAIR_LABEL = 'fiducy app key pair v1';
const STORAGE_KEY_LABEL = 'fiducy app storage key v1';

export function generateShareSecret(): string {
  const secret = crypto.getRandomValues(new Uint8Array(SHARE_SECRET_LENGTH));
  return `${SHARE_SECRET_PREFIX}${encodeBase64URL(secret)}`;
}

export async function loadAppKeyring(
  currentSecret: string,
  previousSecrets: readonly string[] = []
): Promise<AppKeyring> {
  const [current, previous] = await Promise.all([
    deriveAppKey(currentSecret),
    Promise.all(previousSecrets.map(deriveAppKey))
  ]);
  return { current, previous };
}

export function exportAppPublicKey({ current }: AppKeyring): string {
  return encodeBase64URL(current.publicKey);
}

export function findAppKey({ current, previous }: AppKeyring, keyID: Bytes): AppKey | null {
  return [current, ...previous].find((appKey) => areBytesEqual(appKey.id, keyID)) ?? null;
}

async function deriveAppKey(secretText: string): Promise<AppKey> {
  const secret = parseShareSecret(secretText);
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, [
    'deriveBits',
    'deriveKey'
  ]);
  secret.fill(0);

  const seed = await crypto.subtle.deriveBits(
    deriveParameters(KEY_PAIR_LABEL),
    material,
    KEY_PAIR_SEED_LENGTH * 8
  );
  const storageKey = await crypto.subtle.deriveKey(
    deriveParameters(STORAGE_KEY_LABEL),
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { ...(await createKeyPairFromSeed(new Uint8Array(seed))), storageKey };
}

function parseShareSecret(secretText: string): Bytes {
  const isShareSecret = secretText.startsWith(SHARE_SECRET_PREFIX);
  const secret = isShareSecret
    ? decodeBase64URL(secretText.slice(SHARE_SECRET_PREFIX.length))
    : null;
  if (secret?.length !== SHARE_SECRET_LENGTH) {
    throw new Error(`The share secret must be ${SHARE_SECRET_PREFIX} followed by 32 bytes`);
  }
  return secret;
}

function deriveParameters(label: string): HkdfParams {
  return { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encodeText(label) };
}
