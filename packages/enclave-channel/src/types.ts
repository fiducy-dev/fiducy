import type { Bytes, Result } from '@fiducy/core';
import type { verifyGatewayAttestation } from '@fiducy/core/attestation';
import type { AttestationPolicyInput, FetchAttestation } from '@fiducy/core/attestation';

export const CHANNEL_FORMAT_VERSION = 1;
export const SHARE_LENGTH = 32;

export interface ConnectSession {
  sessionID: string;
  appID: string;
  userID: string;
}

export interface WindowSession extends ConnectSession {
  recordID: string | null;
  pageOrigin: string;
  appName: string;
}

export interface ProviderCall {
  method: string;
  target: string;
  headers: Array<[name: string, value: string]>;
  body: Bytes;
}

export type DecodeFailure = 'malformed' | 'unsupported_version';
export type OpenFailure = DecodeFailure | 'unknown_key' | 'wrong_key_or_tampered';

export interface EnclaveKey {
  id: Bytes;
  publicKey: Bytes;
}

export interface EnclaveKeySource {
  read: () => Promise<Result<EnclaveKey, string>>;
  forget: (keyID: Bytes) => Promise<void>;
}

export interface EnclaveKeySourceInput extends AttestationPolicyInput {
  fetch?: FetchAttestation;
  verifyAttestation?: typeof verifyGatewayAttestation;
}

export interface SealingKeyPair extends EnclaveKey {
  privateKey: CryptoKey;
}

export interface SealedBytes {
  encapsulatedKey: Bytes;
  ciphertext: Bytes;
}

export interface SealedMessageBinding {
  label: string;
  ids: readonly string[];
}

export interface EnclaveConnection {
  gatewayURL: string;
  enclaveKeys: EnclaveKeySource;
}

export interface PostSealedInput extends EnclaveConnection {
  route: string;
  headers: Record<string, string>;
  seal: (enclaveKey: EnclaveKey) => Promise<Bytes>;
  signal?: AbortSignal;
}

export interface ConnectRequest {
  provider: string;
  apiKey: string;
  replyPublicKey: Bytes;
}

export interface ConnectedKey {
  recordID: string;
  handle: string;
  userShare: Bytes;
}

export interface TicketRequest {
  userShare: Bytes;
  replyPublicKey: Bytes;
}

export interface IssuedTicket {
  ticket: string;
  ticketID: string;
  expiresAt: number;
}

export interface UserHalfContent {
  ticket: string;
  call: ProviderCall | null;
}

export interface SendUserHalfInput extends UserHalfContent {
  requestID: string;
  signal?: AbortSignal;
}

export type AppKeyTestName = 'new key' | 'current key';

export interface AppKeyStatus {
  status: 'approved' | 'pending';
}

export interface AppKeyChallenge {
  token: string;
  newKeyTest: string;
  currentKeyTest: string | null;
}

export interface AppKeyAnswers {
  token: string;
  newKeyAnswer: string;
  currentKeyAnswer: string | null;
}

export interface NativeDecapsulationKey {
  mlKEMKey: CryptoKey;
  x25519Key: CryptoKey;
  x25519PublicKey: Bytes;
}

export interface MLKEMCrypto {
  importKey: (
    format: 'raw-seed',
    seed: Bytes,
    algorithm: 'ML-KEM-768',
    isExtractable: boolean,
    usages: ['decapsulateBits']
  ) => Promise<CryptoKey>;
  decapsulateBits: (
    algorithm: 'ML-KEM-768',
    key: CryptoKey,
    ciphertext: Bytes
  ) => Promise<ArrayBuffer>;
}
