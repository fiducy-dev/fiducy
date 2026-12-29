import type { CallRules } from '@fiducy/app-share/enclave';
import type { Bytes, Result } from '@fiducy/core';
import type { ProviderCall, SealingKeyPair } from '@fiducy/enclave-channel';
import type { RecordContext, VaultDependencies, VaultUser } from '@fiducy/fiducy-share';
import type { ProviderRegistry, TokenUsage } from '@fiducy/providers';

export interface ManagedVault {
  user: VaultUser;
  recordID: string | null;
}

export interface NewSession extends VaultUser {
  recordID: string | null;
  pageOrigin: string;
}

export interface StoredSession extends NewSession {
  expiresAt: number;
  finishTokenHash: string | null;
}

export interface RegisteredApp {
  name: string;
  allowedOrigins: string[];
}

export interface CallUsage extends RecordContext {
  provider: string;
  usage: TokenUsage;
}

export interface EnclaveDependencies {
  vault: VaultDependencies;
  ticketKeys: TicketKeySource;
  appKeys: AppKeyStore;
  enclaveKeyPair: SealingKeyPair;
  providerRegistry: ProviderRegistry;
  authenticateApp: (appSecret: string) => Promise<string | null>;
  isDashboard: (headers: Headers) => boolean;
  readApp: (appID: string) => Promise<RegisteredApp | null>;
  recordUsage: (usage: CallUsage) => Promise<void>;
  matchMilliseconds?: number;
}

export interface TamperCheck {
  sign: (texts: string[]) => Promise<Result<string, FailureCode>>;
  verify: (texts: string[], check: string) => Promise<Result<boolean, FailureCode>>;
}

export interface SignedItem {
  value: string;
  expiresAt: number | null;
  check: string;
}

export interface StoredAppKey {
  publicKey: string;
  savedAt: number;
}

export interface CheckedAppKey {
  appKey: StoredAppKey;
  check: string;
}

export interface AppKeySummary {
  fingerprint: string;
  savedAt: number;
}

export interface AppKeyStore {
  tamperCheck: TamperCheck;
  readApproved: (appID: string) => Promise<Result<StoredAppKey | null, FailureCode>>;
  readPending: (appID: string) => Promise<Result<StoredAppKey | null, FailureCode>>;
  savePending: (appID: string, publicKey: string) => Promise<Result<null, FailureCode>>;
  approve: (appID: string, publicKey: string) => Promise<Result<null, FailureCode>>;
}

export interface AppKeyTest {
  answerHash: string;
  sealed: string;
}

export interface PendingChallenge {
  appID: string;
  publicKey: string;
  currentKey: string | null;
  newKeyAnswerHash: string;
  currentKeyAnswerHash: string | null;
  expiresAt: number;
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

export interface MessageLimits {
  maximumBytes: number;
  sender: string;
}

export type MessageReader = (
  request: Request,
  limits: MessageLimits,
  answer: (message: Result<Bytes, FailureCode>) => Promise<Response | null>
) => Promise<Response | null>;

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
  stopWaiting: () => void;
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
  | 'gateway-busy'
  | 'message-too-large'
  | TicketFailure
  | 'ticket-revoked'
  | 'app-key-changed'
  | 'app-key-not-approved'
  | 'app-key-not-proven'
  | 'app-not-recognized'
  | 'dashboard-not-recognized'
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
