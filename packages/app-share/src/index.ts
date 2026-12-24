export { createEnclaveKeySource } from '@fiducy/enclave-channel';

export { exportAppPublicKey, generateShareSecret, loadAppKeyring } from './appKey.ts';
export { registerAppKey } from './registerAppKey.ts';
export { createProviderFetch, sendAppHalfWithoutPrompt } from './sendAppHalf.ts';
export { acceptHandle, rotateStoredShare } from './storedShare.ts';

export type { AcceptedHandle, AppHalfInput, AppKey, AppKeyring } from './types.ts';
export type { RegisterAppKeyInput, RegisteredAppKey } from './types.ts';
export type { AppShareContext, AppUser, CallRules, ProviderFetch } from './types.ts';
export type { EnclaveKey, EnclaveKeySource, EnclaveKeySourceInput } from '@fiducy/enclave-channel';
export type { OpenFailure } from '@fiducy/enclave-channel';
