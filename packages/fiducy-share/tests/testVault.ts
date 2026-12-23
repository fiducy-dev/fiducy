import type { Result } from '@fiducy/core';

import { createLocalShareSource, createMemoryItemStore, finishRecord, startRecord } from '../src';
import type { VaultDependencies } from '../src';
import { generateRandomBytes } from '../src/encoding.ts';
import { WINDOW_ORIGIN, createTestPasskey } from './testPasskey.ts';

export const user = { appId: 'app_1', userId: 'user_1' };
export const API_KEY = 'sk-test-the-api-key';

export function createTestVault(changes: Partial<VaultDependencies> = {}): VaultDependencies {
  return {
    records: createMemoryItemStore(),
    userItems: createMemoryItemStore(),
    shareSource: createLocalShareSource(generateRandomBytes(32)),
    windowOrigin: WINDOW_ORIGIN,
    ...changes
  };
}

export function unwrap<Value>(result: Result<Value, unknown>): Value {
  if (!result.ok) throw new Error(`Unexpected failure: ${result.error}`);
  return result.value;
}

// Adds a first API key the way the window does.
export async function addFirstKey(vault: VaultDependencies) {
  const testPasskey = await createTestPasskey();
  const started = await startRecord(vault, user, 'openai', API_KEY);
  const context = { ...user, recordId: started.recordId };
  const firstPasskey = { passkey: testPasskey.passkey, wrappedWrappingKey: 'wrapped-key' };
  unwrap(await finishRecord(vault, { context, wrappedUserShare: 'wrapped-share', firstPasskey }));
  return { ...started, context, testPasskey };
}
