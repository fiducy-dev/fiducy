// The enclave's side of the app share, kept apart so an app server never imports it.
export { openAppHalf } from './appHalf.ts';
export { ENCLAVE_KEY_ROUTE, hashEnclaveKeyForAttestation } from './enclaveKey.ts';
export { sealHandle } from './handle.ts';
export { APP_HALF_HEADER, REQUEST_ID_HEADER } from './providerFetch.ts';
export { UNKNOWN_ENCLAVE_KEY_ERROR } from './providerFetch.ts';
export { KEY_PAIR_SEED_LENGTH, createKeyPairFromSeed } from './seal.ts';

export type { SealingKeyPair } from './seal.ts';
export type { AppShareContext, OpenFailure, ProviderCall } from './types.ts';
