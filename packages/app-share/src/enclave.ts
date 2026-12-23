// The enclave's side of the app share, kept apart so an app server never imports it.
export { openAppHalf } from './appHalf.ts';
export { ENCLAVE_KEY_ROUTE, hashEnclaveKeyForAttestation } from './enclaveKey.ts';
export { sealHandle } from './handle.ts';
export { KEY_PAIR_SEED_LENGTH, createKeyPairFromSeed } from './seal.ts';
export { APP_HALF_ROUTE, REQUEST_ID_HEADER } from './sendAppHalf.ts';
export { UNKNOWN_ENCLAVE_KEY_ERROR } from './sendAppHalf.ts';

export type { SealingKeyPair } from './seal.ts';
export type { AppHalfContent, AppShareContext, OpenFailure, ProviderCall } from './types.ts';
