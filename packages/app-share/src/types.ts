import type { Bytes } from '@fiducy/core';

// Bump this whenever the layout or the crypto of a handle, stored share or app half changes.
export const APP_SHARE_FORMAT_VERSION = 1;

export const APP_SHARE_LENGTH = 32;
export const NONCE_LENGTH = 12;

// Which record an app share belongs to. The same three IDs as the user share's context.
export interface AppShareContext {
  appId: string;
  userId: string;
  recordId: string;
}

// Who is signed in to the app. The record ID comes from the handle or the stored share.
export type AppUser = Omit<AppShareContext, 'recordId'>;

export interface OpenedAppShare {
  recordId: string;
  appShare: Bytes;
}

// The part of a provider call that the app half is locked to.
export interface ProviderCall {
  requestId: string;
  method: string;
  // Path and query, for example "/openai/v1/chat/completions".
  target: string;
  body: Bytes;
}

export type OpenFailure =
  | 'malformed'
  | 'unsupported_version'
  | 'unknown_key'
  | 'wrong_key_or_tampered';
