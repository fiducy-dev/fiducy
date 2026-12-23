import type { CallRules } from '@fiducy/app-share/enclave';
import type { Bytes, Result } from '@fiducy/core';
import type { ProviderCall, SealingKeyPair } from '@fiducy/enclave-channel';
import type { RecordContext, VaultDependencies, VaultUser } from '@fiducy/fiducy-share';
import type { ProviderRegistry, TokenUsage } from '@fiducy/providers';

export interface StoredSession extends VaultUser {
  recordID: string | null;
  pageOrigin: string;
}

export interface RegisteredApp {
  name: string;
  publicKey: Bytes;
  allowedOrigins: string[];
}

export interface CallUsage extends RecordContext {
  provider: string;
  usage: TokenUsage;
}

export interface EnclaveDependencies {
  vault: VaultDependencies;
  ticketKeys: TicketKeySource;
  enclaveKeyPair: SealingKeyPair;
  providerRegistry: ProviderRegistry;
  authenticateApp: (appSecret: string) => Promise<string | null>;
  readApp: (appID: string) => Promise<RegisteredApp | null>;
  recordUsage: (usage: CallUsage) => Promise<void>;
  matchMilliseconds?: number;
}

export interface TicketKeySource {
  read: (period: number) => Promise<Result<CryptoKey, TicketKeyFailure>>;
}

export type TicketKeyFailure = 'no_ticket_key' | 'key_service_unavailable';

export interface TicketContent extends RecordContext {
  ticketID: string;
  expiresAt: number;
  userShare: Bytes;
}

export type TicketFailure = 'ticket-invalid' | 'ticket-expired' | 'key-service-unavailable';

export type Side = 'user' | 'app';

export interface UserHalf {
  ticket: TicketContent;
  call: ProviderCall | null;
}

export interface AppHalf {
  appID: string;
  sealed: Bytes;
}

export interface Halves {
  user: Result<UserHalf, FailureCode>;
  app: AppHalf;
}

export type Answers = Record<Side, Response>;

export interface WaitingHalf {
  side: Side;
  half: Halves[Side];
  signal: AbortSignal;
  answer: (answers: Answers) => void;
}

export interface HalfMatcher {
  submit: <Name extends Side>(
    requestID: string,
    side: Name,
    half: Halves[Name],
    signal: AbortSignal
  ) => Promise<Response>;
}

export interface CallToMake {
  context: RecordContext;
  call: ProviderCall;
  rules: CallRules;
  shares: { appShare: Bytes; userShare: Bytes };
}

export type FailureCode =
  | TicketFailure
  | 'ticket-revoked'
  | 'app-not-recognized'
  | 'call-failed'
  | 'endpoint-not-allowed'
  | 'half-missing'
  | 'halves-mismatch'
  | 'key-cannot-be-opened'
  | 'malformed'
  | 'model-not-allowed'
  | 'no-record'
  | 'origin-not-allowed'
  | 'provider-error'
  | 'provider-mismatch'
  | 'provider-unreachable'
  | 'request-id-used'
  | 'send-one-prompt'
  | 'session-not-found'
  | 'unknown-enclave-key'
  | 'unknown-provider';
