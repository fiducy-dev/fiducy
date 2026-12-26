import type { Bytes } from '../types.ts';

export type CBORKey = number | string;

export type CBORValue =
  | number
  | string
  | boolean
  | null
  | Bytes
  | CBORValue[]
  | Map<CBORKey, CBORValue>
  | CBORTaggedValue;

export interface CBORTaggedValue {
  tag: number;
  value: CBORValue;
}

export interface CBORCursor {
  bytes: Bytes;
  offset: number;
}

export interface DERElement {
  tag: number;
  start: number;
  contentStart: number;
  end: number;
}

export interface DERLength {
  length: number;
  headerEnd: number;
}

export interface ParsedCertificate {
  der: Bytes;
  signedBytes: Bytes;
  signatureAlgorithm: Bytes;
  signature: Bytes;
  issuer: Bytes;
  subject: Bytes;
  subjectPublicKeyInfo: Bytes;
  validFrom: Date;
  validUntil: Date;
  isCertificateAuthority: boolean;
  pathLengthConstraint: number | null;
  canSignCertificates: boolean;
  hasUnknownCriticalExtension: boolean;
}

export interface CertificateExtension {
  identifier: string;
  isCritical: boolean;
  value: Bytes;
}

export interface BasicConstraints {
  isCertificateAuthority: boolean;
  pathLengthConstraint: number | null;
}

export type ChainVerdict = 'trusted' | 'untrusted' | 'expired';

export interface COSESignedMessage {
  protectedHeader: Bytes;
  payload: Bytes;
  signature: Bytes;
}

export interface NitroAttestationPayload {
  moduleID: string;
  timestamp: Date;
  pcrs: Map<number, Bytes>;
  certificate: Bytes;
  certificateBundle: Bytes[];
  nonce: Bytes | null;
  userData: Bytes | null;
  publicKey: Bytes | null;
}

export type AttestationFormat = 'aws-nitro-cbor' | 'google-confidential-space-pki';

export interface AttestationDocument {
  format: AttestationFormat;
  document: Bytes;
}

export interface ConfidentialSpaceToken {
  algorithm: unknown;
  certificateChain: Bytes[];
  claims: Record<string, unknown>;
  signedBytes: Bytes;
  signature: Bytes;
}

export interface VerifyAttestationInput {
  document: Bytes;
  nonce: Bytes;
  expectedPCR0s: string[];
  expectedPCR16s?: string[];
}

export interface VerifyNitroAttestationInput extends VerifyAttestationInput {
  expectedPCR16s: string[];
}

export interface PCRMeasurements {
  pcr0: string;
  pcr16: string | null;
}

export interface VerifiedAttestation extends PCRMeasurements {
  moduleID: string;
  timestamp: Date;
  userData: Bytes | null;
  publicKey: Bytes | null;
}

export type AttestationError =
  | 'malformed_document'
  | 'webcrypto_unavailable'
  | 'unsupported_algorithm'
  | 'untrusted_certificate_chain'
  | 'certificate_not_valid_at_timestamp'
  | 'invalid_signature'
  | 'nonce_mismatch'
  | 'debug_mode_enclave'
  | 'unprotected_machine'
  | 'unexpected_pcr0'
  | 'unexpected_pcr16';

export type GatewayAttestationError = AttestationError | 'attestation_unavailable';

export type AttestationDecision = 'verify' | 'skip' | 'refuse';

export type FetchAttestation = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

export interface AttestationPolicyInput {
  gatewayURL: string;
  enclavePCR0?: string | null;
  enclavePCR16?: string | null;
  skipAttestation?: boolean;
}

export interface VerifyGatewayInput {
  gatewayURL: string;
  enclavePCR0: string;
  enclavePCR16: string;
  fetch?: FetchAttestation;
  timeoutMilliseconds?: number;
}

export interface GatewayCheckInput extends AttestationPolicyInput {
  fetch?: FetchAttestation;
  timeoutMilliseconds?: number;
}

export type GatewayCheck = { ok: true; warning: string | null } | { ok: false; refusal: string };

export interface AttestationResponseBody {
  data: { format?: string; document?: string } | null;
}
