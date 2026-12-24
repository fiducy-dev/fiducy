import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import { decodeBase64URL, encodeBase64URL, encodeFields } from '@fiducy/enclave-channel';
import { encodeText } from '@fiducy/enclave-channel';
import type { ItemStore, SecretSource } from '@fiducy/fiducy-share';

import type { FailureCode, TamperCheck } from './types.ts';

const SECRET_ITEM = JSON.stringify(['app-key-check-secret']);
const ALGORITHM = { name: 'HMAC', hash: 'SHA-256' };

export function createTamperCheck(items: ItemStore, secrets: SecretSource): TamperCheck {
  let loading: Promise<Result<CryptoKey, FailureCode>> | null = null;

  async function readKey(): Promise<Result<CryptoKey, FailureCode>> {
    loading ??= loadKey(items, secrets).catch(() => fail('key-service-unavailable'));
    const key = await loading;
    if (!key.ok) loading = null;
    return key;
  }

  return {
    sign: async (texts) => {
      const key = await readKey();
      if (!key.ok) return key;
      const check = await crypto.subtle.sign(ALGORITHM, key.value, encodeTexts(texts));
      return succeed(encodeBase64URL(new Uint8Array(check)));
    },
    verify: async (texts, check) => {
      const key = await readKey();
      if (!key.ok) return key;
      const decoded = decodeBase64URL(check);
      if (!decoded) return succeed(false);
      return succeed(await crypto.subtle.verify(ALGORITHM, key.value, decoded, encodeTexts(texts)));
    }
  };
}

async function loadKey(
  items: ItemStore,
  secrets: SecretSource
): Promise<Result<CryptoKey, FailureCode>> {
  if (!(await items.read(SECRET_ITEM))) await items.create(SECRET_ITEM, await secrets.create());
  const secret = await secrets.open((await items.read(SECRET_ITEM)) ?? '');
  if (!secret.ok) return fail('key-service-unavailable');
  const uses: KeyUsage[] = ['sign', 'verify'];
  const key = await crypto.subtle.importKey('raw', secret.value, ALGORITHM, false, uses);
  secret.value.fill(0);
  return succeed(key);
}

function encodeTexts(texts: string[]) {
  return encodeFields(texts.map(encodeText));
}
