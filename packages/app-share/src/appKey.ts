import type { Bytes } from '@fiducy/core';

import { areBytesEqual, decodeBase64URL, encodeBase64URL, encodeText } from './encoding.ts';
import { KEY_PAIR_SEED_LENGTH, createKeyPairFromSeed } from './seal.ts';
import type { SealingKeyPair } from './seal.ts';

const APP_SECRET_LENGTH = 32;
const APP_SECRET_PREFIX = 'fiducy_app_secret_key_';
const KEY_PAIR_LABEL = 'fiducy app key pair v1';
const STORAGE_KEY_LABEL = 'fiducy app storage key v1';

// Everything the app server derives from its one secret.
export interface AppKey extends SealingKeyPair {
  // Locks app shares in the app's own database. Symmetric, so a stolen database stays safe
  // even from a quantum computer.
  storageKey: CryptoKey;
}

// The current key locks new shares. Previous keys only open old ones, while a rotation is under way.
export interface AppKeyring {
  current: AppKey;
  previous: AppKey[];
}

export function generateAppSecret(): string {
  const secret = crypto.getRandomValues(new Uint8Array(APP_SECRET_LENGTH));
  return `${APP_SECRET_PREFIX}${encodeBase64URL(secret)}`;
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

// What the app registers with Fiducy, so the enclave can seal app shares to it.
export function exportAppPublicKey({ current }: AppKeyring): string {
  return encodeBase64URL(current.publicKey);
}

export function findAppKey({ current, previous }: AppKeyring, keyId: Bytes): AppKey | null {
  return [current, ...previous].find((appKey) => areBytesEqual(appKey.id, keyId)) ?? null;
}

async function deriveAppKey(secretText: string): Promise<AppKey> {
  const secret = parseAppSecret(secretText);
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

function parseAppSecret(secretText: string): Bytes {
  const isAppSecret = secretText.startsWith(APP_SECRET_PREFIX);
  const secret = isAppSecret ? decodeBase64URL(secretText.slice(APP_SECRET_PREFIX.length)) : null;
  if (secret?.length !== APP_SECRET_LENGTH) {
    // Never put the value itself in the message: it would end up in logs.
    throw new Error(`The app secret key must be ${APP_SECRET_PREFIX} followed by 32 bytes`);
  }
  return secret;
}

function deriveParameters(label: string): HkdfParams {
  return { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encodeText(label) };
}
