import { fail } from '../result.ts';
import { decodeBase64, encodeHex } from './bytes.ts';
import { verifyConfidentialSpaceToken } from './confidentialSpace.ts';
import { ATTESTATION_NONCE_LENGTH, ATTESTATION_ROUTE } from './constants.ts';
import { ATTESTATION_TIMEOUT_MILLISECONDS, AWS_NITRO_ROOT_FINGERPRINT } from './constants.ts';
import { CONFIDENTIAL_SPACE_ATTESTATION_FORMAT } from './constants.ts';
import { GOOGLE_CONFIDENTIAL_SPACE_ROOT_FINGERPRINT } from './constants.ts';
import { NITRO_ATTESTATION_FORMAT } from './constants.ts';
import { assertExpectedPCRs } from './input.ts';
import { parsePCRList } from './pcr.ts';
import { verifyAttestationWithRoot } from './verifyAttestation.ts';

import type { Result } from '../types.ts';
import type {
  AttestationDocument,
  AttestationFormat,
  AttestationResponseBody,
  FetchAttestation,
  GatewayAttestationError
} from './types.ts';
import type { VerifiedAttestation, VerifyGatewayInput } from './types.ts';

function createNonce(): string {
  return encodeHex(crypto.getRandomValues(new Uint8Array(ATTESTATION_NONCE_LENGTH)));
}

function buildAttestationURL(gatewayURL: string, nonce: string): string {
  const url = new URL(ATTESTATION_ROUTE, gatewayURL);
  url.searchParams.set('nonce', nonce);
  return url.toString();
}

function isKnownFormat(format: string | undefined): format is AttestationFormat {
  return format === NITRO_ATTESTATION_FORMAT || format === CONFIDENTIAL_SPACE_ATTESTATION_FORMAT;
}

async function readDocument(
  fetchAttestation: FetchAttestation,
  url: string,
  signal: AbortSignal
): Promise<AttestationDocument | null> {
  try {
    const response = await fetchAttestation(url, { signal });
    if (!response.ok) return null;
    const body = (await response.json()) as AttestationResponseBody;
    const { format, document } = body.data ?? {};
    if (!isKnownFormat(format) || !document) return null;
    return { format, document: decodeBase64(document) };
  } catch {
    return null;
  }
}

function waitForAbort(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(null), { once: true });
  });
}

async function fetchDocument(
  fetchAttestation: FetchAttestation,
  url: string,
  timeoutMilliseconds: number
): Promise<AttestationDocument | null> {
  const signal = AbortSignal.timeout(timeoutMilliseconds);
  return Promise.race([readDocument(fetchAttestation, url, signal), waitForAbort(signal)]);
}

export async function verifyGatewayWithRoot(
  {
    gatewayURL,
    enclavePCR0,
    enclavePCR16,
    fetch: fetchAttestation = (url, init) => fetch(url, init),
    timeoutMilliseconds = ATTESTATION_TIMEOUT_MILLISECONDS
  }: VerifyGatewayInput,
  nitroRootFingerprint: string,
  confidentialSpaceRootFingerprint = GOOGLE_CONFIDENTIAL_SPACE_ROOT_FINGERPRINT
): Promise<Result<VerifiedAttestation, GatewayAttestationError>> {
  const expectedPCR0s = parsePCRList(enclavePCR0);
  const expectedPCR16s = parsePCRList(enclavePCR16);
  assertExpectedPCRs(expectedPCR0s, expectedPCR16s);
  const nonce = createNonce();
  const url = buildAttestationURL(gatewayURL, nonce);
  const attestation = await fetchDocument(fetchAttestation, url, timeoutMilliseconds);
  if (!attestation) return fail('attestation_unavailable');
  const encodedNonce = new TextEncoder().encode(nonce);
  const { format, document } = attestation;
  const expected = { document, nonce: encodedNonce, expectedPCR0s, expectedPCR16s };
  return format === CONFIDENTIAL_SPACE_ATTESTATION_FORMAT
    ? verifyConfidentialSpaceToken(expected, confidentialSpaceRootFingerprint)
    : verifyAttestationWithRoot(expected, nitroRootFingerprint);
}

export async function verifyGatewayAttestation(
  input: VerifyGatewayInput
): Promise<Result<VerifiedAttestation, GatewayAttestationError>> {
  return verifyGatewayWithRoot(input, AWS_NITRO_ROOT_FINGERPRINT);
}
