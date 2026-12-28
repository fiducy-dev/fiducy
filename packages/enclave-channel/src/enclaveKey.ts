import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { decideAttestation, describeAttestationError } from '@fiducy/core/attestation';
import { describeRefusedAttestation, describeSkippedAttestation } from '@fiducy/core/attestation';
import { isLocalGateway, verifyGatewayAttestation } from '@fiducy/core/attestation';
import type { AttestationPolicyInput, FetchAttestation } from '@fiducy/core/attestation';

import { areBytesEqual, decodeBase64URL, encodeFields, encodeText } from './encoding.ts';
import { hashBytes } from './encoding.ts';
import type { EnclaveKey, EnclaveKeySource, EnclaveKeySourceInput } from './types.ts';

export const ENCLAVE_KEY_ROUTE = '/enclave-key';

const ENCLAVE_KEY_LABEL = 'fiducy enclave key v1';
const MAXIMUM_AGE_MILLISECONDS = 60 * 60 * 1000;
const TIMEOUT_MILLISECONDS = 10_000;

export async function hashEnclaveKeyForAttestation(publicKey: Bytes): Promise<Bytes> {
  return hashBytes(encodeFields([encodeText(ENCLAVE_KEY_LABEL), publicKey]));
}

export function createEnclaveKeySource(input: EnclaveKeySourceInput): EnclaveKeySource {
  let cached: { key: Promise<Result<EnclaveKey, string>>; expiresAt: number } | null = null;

  const read = async () => {
    if (!cached || cached.expiresAt <= Date.now()) {
      cached = { key: fetchEnclaveKey(input), expiresAt: Date.now() + MAXIMUM_AGE_MILLISECONDS };
    }
    const attempt = cached;
    const result = await attempt.key;
    if (!result.ok && cached === attempt) cached = null;
    return result;
  };

  const forget = async (keyID: Bytes) => {
    const attempt = cached;
    const result = await attempt?.key;
    if (result?.ok && areBytesEqual(result.value.id, keyID) && cached === attempt) cached = null;
  };

  return { read, forget };
}

async function fetchEnclaveKey(input: EnclaveKeySourceInput): Promise<Result<EnclaveKey, string>> {
  try {
    const decision = decideAttestation(input);
    if (decision === 'refuse') return fail(describeRefusedAttestation(input));

    const publicKey = await fetchPublicKey(input);
    if (!publicKey) return fail(`${input.gatewayURL} did not return an enclave key`);
    const enclaveKey = { id: await hashBytes(publicKey), publicKey };

    if (decision === 'skip') {
      if (!isLocalGateway(input.gatewayURL)) {
        console.warn(describeSkippedAttestation(input.gatewayURL));
      }
      return succeed(enclaveKey);
    }

    const verify = input.verifyAttestation ?? verifyGatewayAttestation;
    const attestation = await verify({
      gatewayURL: input.gatewayURL,
      enclavePCR0: input.enclavePCR0 ?? '',
      enclavePCR16: input.enclavePCR16 ?? '',
      fetch: input.fetch
    });
    if (!attestation.ok) return fail(describeAttestationError(attestation.error));

    const { userData } = attestation.value;
    const expectedUserData = await hashEnclaveKeyForAttestation(publicKey);
    if (!userData || !areBytesEqual(userData, expectedUserData)) {
      return fail('The enclave key does not match the one in the attestation');
    }
    return succeed(enclaveKey);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return fail(`The enclave check failed: ${reason}`);
  }
}

async function fetchPublicKey({ gatewayURL, fetch: fetchGateway = fetch }: EnclaveKeySourceInput) {
  const signal = AbortSignal.timeout(TIMEOUT_MILLISECONDS);
  const response = await fetchGateway(new URL(ENCLAVE_KEY_ROUTE, gatewayURL).toString(), {
    signal
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { data?: { publicKey?: unknown } } | null;
  const publicKey = body?.data?.publicKey;
  return typeof publicKey === 'string' ? decodeBase64URL(publicKey) : null;
}
