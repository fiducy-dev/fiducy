import type { ItemStore } from './itemStore.ts';
import type { ShareSource } from './shareSource.ts';

// Bump this whenever the crypto of a stored record changes.
export const RECORD_FORMAT_VERSION = 1;
export const SHARE_LENGTH = 32;

// One person in one app. Fiducy never learns that two of these are the same person.
export interface VaultUser {
  appId: string;
  userId: string;
}

export interface RecordContext extends VaultUser {
  recordId: string;
}

// Everything here is base64url text, ready to be stored and sent as JSON.
export interface StoredPasskey {
  credentialId: string;
  userHandle: string;
  // SPKI format, which is what the browser's getPublicKey() returns.
  publicKey: string;
  publicKeyAlgorithm: number;
}

// The wrapped items come from the user's window. Fiducy keeps them and can't open them.
export interface PasskeyWithWrappingKey {
  passkey: StoredPasskey;
  wrappedWrappingKey: string;
}

export interface VaultDependencies {
  // Two stores, so that one stolen table never holds both Fiducy's shares and the users' ones.
  records: ItemStore;
  userItems: ItemStore;
  shareSource: ShareSource;
  // The exact address of the Fiducy window, such as "https://vault.fiducy.dev".
  windowOrigin: string;
}
