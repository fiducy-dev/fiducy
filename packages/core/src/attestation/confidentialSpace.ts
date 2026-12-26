import { fail, succeed } from '../result.ts';
import { decodeBase64, encodeHex } from './bytes.ts';
import { parseCertificate } from './certificate.ts';
import { verifyCertificateChain, verifyRSASignature } from './chain.ts';
import { isJSONObject, parseConfidentialSpaceToken } from './confidentialSpaceToken.ts';
import { CONFIDENTIAL_SPACE_AUDIENCE, CONFIDENTIAL_SPACE_ISSUER } from './constants.ts';
import { CONFIDENTIAL_SPACE_CERTIFICATE_COUNT } from './constants.ts';
import { CONFIDENTIAL_SPACE_CONFIG_VARIABLE, CONFIDENTIAL_SPACE_HARDWARE } from './constants.ts';
import { CONFIDENTIAL_SPACE_IMAGE_LABEL, CONFIDENTIAL_SPACE_SOFTWARE } from './constants.ts';
import { CONFIDENTIAL_SPACE_PRODUCTION_DEBUG_STATUS } from './constants.ts';
import { CONFIDENTIAL_SPACE_USER_DATA_PREFIX } from './constants.ts';
import { MalformedDocumentError } from './errors.ts';
import { assertAttestationInput } from './input.ts';
import { normalizePCR } from './pcr.ts';

import type { Bytes, Result } from '../types.ts';
import type { AttestationError, ConfidentialSpaceToken, PCRMeasurements } from './types.ts';
import type { VerifiedAttestation, VerifyAttestationInput } from './types.ts';

export async function measureConfidentialSpaceImage(imageDigest: string): Promise<string> {
  const labelled = new TextEncoder().encode(`${CONFIDENTIAL_SPACE_IMAGE_LABEL}\n${imageDigest}`);
  return encodeHex(new Uint8Array(await crypto.subtle.digest('SHA-384', labelled)));
}

export function encodeUserDataNonce(userData: Bytes): string {
  const encoded = btoa(String.fromCharCode(...userData));
  return `${CONFIDENTIAL_SPACE_USER_DATA_PREFIX}${encoded}`;
}

function readObject(parent: Record<string, unknown>, name: string): Record<string, unknown> {
  const value = parent[name];
  return isJSONObject(value) ? value : {};
}

function readStrings(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.filter((entry): entry is string => typeof entry === 'string');
}

function readIssueTime({ iat: issuedAt }: Record<string, unknown>): Date {
  if (typeof issuedAt !== 'number') throw new MalformedDocumentError('Token has no issue time');
  return new Date(issuedAt * 1000);
}

function readUserData(nonces: string[]): Bytes | null {
  const entries = nonces.filter((nonce) => nonce.startsWith(CONFIDENTIAL_SPACE_USER_DATA_PREFIX));
  if (entries.length > 1) throw new MalformedDocumentError('Token repeats the user data');
  const encoded = entries[0]?.slice(CONFIDENTIAL_SPACE_USER_DATA_PREFIX.length);
  if (!encoded) return null;
  try {
    return decodeBase64(encoded);
  } catch {
    throw new MalformedDocumentError('Token user data is not base64');
  }
}

async function readTokenError(
  { algorithm, certificateChain, claims, signature, signedBytes }: ConfidentialSpaceToken,
  trustedRootFingerprint: string
): Promise<AttestationError | null> {
  if (algorithm !== 'RS256') return 'unsupported_algorithm';
  const leaf = certificateChain.at(-1);
  if (!leaf || certificateChain.length !== CONFIDENTIAL_SPACE_CERTIFICATE_COUNT) {
    return 'untrusted_certificate_chain';
  }
  const moment = readIssueTime(claims);
  const verdict = await verifyCertificateChain(certificateChain, trustedRootFingerprint, moment);
  if (verdict === 'untrusted') return 'untrusted_certificate_chain';
  if (verdict === 'expired') return 'certificate_not_valid_at_timestamp';
  const { subjectPublicKeyInfo } = parseCertificate(leaf);
  const isSigned = await verifyRSASignature(subjectPublicKeyInfo, signature, signedBytes);
  return isSigned ? null : 'invalid_signature';
}

function readEnvironmentError(claims: Record<string, unknown>): AttestationError | null {
  if (claims.iss !== CONFIDENTIAL_SPACE_ISSUER || claims.aud !== CONFIDENTIAL_SPACE_AUDIENCE) {
    return 'malformed_document';
  }
  if (claims.dbgstat !== CONFIDENTIAL_SPACE_PRODUCTION_DEBUG_STATUS) return 'debug_mode_enclave';
  const space = readObject(readObject(claims, 'submods'), 'confidential_space');
  const isProtected =
    claims.swname === CONFIDENTIAL_SPACE_SOFTWARE &&
    claims.secboot === true &&
    readStrings(claims.hwmodel).some((model) => CONFIDENTIAL_SPACE_HARDWARE.includes(model)) &&
    readStrings(space.support_attributes).includes('STABLE');
  return isProtected ? null : 'unprotected_machine';
}

async function readMeasurements(
  claims: Record<string, unknown>,
  { expectedPCR0s, expectedPCR16s = [] }: VerifyAttestationInput
): Promise<Result<PCRMeasurements, AttestationError>> {
  const container = readObject(readObject(claims, 'submods'), 'container');
  const { image_digest: imageDigest } = container;
  if (typeof imageDigest !== 'string') return fail('unexpected_pcr0');
  const pcr0 = await measureConfidentialSpaceImage(imageDigest);
  if (!expectedPCR0s.map(normalizePCR).includes(pcr0)) return fail('unexpected_pcr0');
  const config = readObject(container, 'env')[CONFIDENTIAL_SPACE_CONFIG_VARIABLE];
  const pcr16 = typeof config === 'string' ? config : null;
  const isExpected = pcr16 !== null && expectedPCR16s.map(normalizePCR).includes(pcr16);
  return isExpected ? succeed({ pcr0, pcr16 }) : fail('unexpected_pcr16');
}

async function checkToken(
  input: VerifyAttestationInput,
  trustedRootFingerprint: string
): Promise<Result<VerifiedAttestation, AttestationError>> {
  const token = parseConfidentialSpaceToken(input.document);
  const { claims } = token;
  const error =
    (await readTokenError(token, trustedRootFingerprint)) ?? readEnvironmentError(claims);
  if (error) return fail(error);
  const nonces = readStrings(claims.eat_nonce);
  if (!nonces.includes(new TextDecoder().decode(input.nonce))) return fail('nonce_mismatch');
  const measurements = await readMeasurements(claims, input);
  if (!measurements.ok) return measurements;
  const machine = readObject(readObject(claims, 'submods'), 'gce');
  return succeed({
    ...measurements.value,
    moduleID: String(machine.instance_id ?? ''),
    timestamp: readIssueTime(claims),
    userData: readUserData(nonces),
    publicKey: null
  });
}

export async function verifyConfidentialSpaceToken(
  input: VerifyAttestationInput,
  trustedRootFingerprint: string
): Promise<Result<VerifiedAttestation, AttestationError>> {
  assertAttestationInput(input);
  if (!globalThis.crypto?.subtle) return fail('webcrypto_unavailable');
  try {
    return await checkToken(input, trustedRootFingerprint);
  } catch (error) {
    if (error instanceof MalformedDocumentError) return fail('malformed_document');
    throw error;
  }
}
