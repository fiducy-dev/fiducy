import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { decideAttestation, verifyGatewayAttestation } from '@fiducy/core/attestation';
import { describeAttestationError, describeRefusedAttestation } from '@fiducy/core/attestation';
import { describeSkippedAttestation, isLocalGateway } from '@fiducy/core/attestation';
import type { AttestationPolicyInput, FetchAttestation } from '@fiducy/core/attestation';

import { areBytesEqual, decodeBase64URL, encodeFields } from './encoding.ts';
import { encodeText, hashBytes } from './encoding.ts';

export const ENCLAVE_KEY_ROUTE = '/enclave-key';

const ENCLAVE_KEY_LABEL = 'fiducy enclave key v1';
const MAXIMUM_AGE_MILLISECONDS = 60 * 60 * 1000;
const TIMEOUT_MILLISECONDS = 10_000;

export interface EnclaveKey {
  id: Bytes;
  publicKey: Bytes;
}

export interface EnclaveKeySource {
  // The error is a sentence for the developer that says why the enclave was refused.
  read: () => Promise<Result<EnclaveKey, string>>;
  // Call this when the enclave says it doesn't know the key, which happens after a restart.
  forget: (keyId: Bytes) => Promise<void>;
}

export interface EnclaveKeySourceInput extends AttestationPolicyInput {
  fetch?: FetchAttestation;
  // Tests replace this to trust their own root certificate.
  verifyAttestation?: typeof verifyGatewayAttestation;
}

// The enclave puts this in the attestation's user_data. Nitro allows 1,024 bytes there and the
// hybrid public key is 1,216, so the document carries its hash and the key travels beside it.
export async function hashEnclaveKeyForAttestation(publicKey: Bytes): Promise<Bytes> {
  return hashBytes(encodeFields([encodeText(ENCLAVE_KEY_LABEL), publicKey]));
}

// Checks the enclave once and remembers its key for an hour, instead of on every call.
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

  const forget = async (keyId: Bytes) => {
    const attempt = cached;
    const result = await attempt?.key;
    // Another call may have fetched the new key already, so only drop the one that was refused.
    if (result?.ok && areBytesEqual(result.value.id, keyId) && cached === attempt) cached = null;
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
