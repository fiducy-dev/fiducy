export { openAppHalf } from './appHalf.ts';
export { ENCLAVE_KEY_ROUTE, hashEnclaveKeyForAttestation } from './enclaveKey.ts';
export { sealHandle } from './handle.ts';
export { createKeyPairFromSeed } from './seal.ts';
export { APP_HALF_ROUTE, REQUEST_ID_HEADER, UNKNOWN_ENCLAVE_KEY_ERROR } from './sendAppHalf.ts';

export type { AppHalfContent, AppShareContext, OpenFailure, ProviderCall } from './types.ts';
export type { SealingKeyPair } from './types.ts';
