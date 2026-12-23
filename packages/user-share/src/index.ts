export { openWrappingKey, storeUserShare } from './connect.ts';
export { decodeBase64URL, decodeWrappedSecret } from './encoding.ts';
export { encodeBase64URL, encodeWrappedSecret } from './encoding.ts';
export { NONCE_LENGTH, PRF_OUTPUT_LENGTH, USER_SHARE_FORMAT_VERSION } from './types.ts';
export { USER_SHARE_LENGTH, WRAPPING_KEY_LENGTH } from './types.ts';
export { unlockUserShare } from './unlock.ts';
export { derivePrfKey, generateWrappingKey, unwrapUserShare, unwrapWrappingKey } from './wrap.ts';
export { wrapUserShare, wrapWrappingKey } from './wrap.ts';

export type { OpenedWrappingKey, OpenFailure, PasskeyFailure, PrfKey } from './types.ts';
export type { UnwrapFailure, UserShareContext, VaultClient } from './types.ts';
export type { WindowDependencies, WrappedSecret } from './types.ts';
export type { WrappedUserShare, WrappedWrappingKey } from './types.ts';
