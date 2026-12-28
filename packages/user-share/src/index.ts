export { prepareVault, storeUserShare } from './connect.ts';
export { decodeBase64URL, decodeWrappedSecret } from './encoding.ts';
export { encodeBase64URL, encodeWrappedSecret } from './encoding.ts';
export { addPasskey, addRecoveryCode, rememberDevice } from './manage.ts';
export { NONCE_LENGTH, PRF_OUTPUT_LENGTH, USER_SHARE_FORMAT_VERSION } from './types.ts';
export { USER_SHARE_LENGTH, WRAPPING_KEY_LENGTH } from './types.ts';
export { openVault, openWithPasskey, openWithRecoveryCode, readUserShare } from './unlock.ts';
export { derivePrfKey, generateWrappingKey, unwrapUserShare, unwrapWrappingKey } from './wrap.ts';
export { wrapUserShare, wrapWrappingKey } from './wrap.ts';

export type { AddMethodFailure, OpenFailure, OpenedVault, PasskeyFailure } from './types.ts';
export type { PreparedVault, PrfKey, UnwrapFailure, UserShareContext } from './types.ts';
export type { VaultClient, WindowDependencies, WrappedSecret } from './types.ts';
export type { WrappedUserShare, WrappedWrappingKey } from './types.ts';
