import type { Bytes, Result } from '@fiducy/core';
import type { UnwrapShareFailure } from '@fiducy/fiducy-share';

export interface GoogleKeyServiceOptions {
  identityProvider: string;
  readIdentityToken: () => Promise<string>;
  tokenEndpoint?: string;
  keyServiceEndpoint?: string;
  certificateAuthority?: string;
}

export interface GoogleRequestOptions {
  certificateAuthority?: string;
  accessToken?: string;
}

export interface GoogleResponse {
  status: number;
  body: Record<string, unknown>;
}

export interface AccessToken {
  value: string;
  expiresAt: number;
}

export type KeyContext = Record<string, string>;

export interface GoogleKeyService {
  encrypt: (keyName: string, context: KeyContext, plaintext: Bytes) => Promise<Bytes>;
  decrypt: (
    keyName: string,
    context: KeyContext,
    ciphertext: Bytes
  ) => Promise<Result<Bytes, UnwrapShareFailure>>;
}

export interface AttestationTokenInput {
  audience: string;
  nonces: string[];
  socketPath?: string;
}
