import { NITRO_ATTESTATION_FORMAT } from '@fiducy/core/attestation';

import { ATTESTATION_PATH } from './constants';

import type { AttestationSource } from './types';

export function createEnclaverAttestation(
  apiURL: string,
  userData?: Uint8Array
): AttestationSource {
  return async (nonce) => {
    const body = {
      ...(nonce && { nonce: Buffer.from(nonce).toString('base64') }),
      ...(userData && { user_data: Buffer.from(userData).toString('base64') })
    };
    const response = await fetch(new URL(ATTESTATION_PATH, apiURL), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) return null;
    const document = new Uint8Array(await response.arrayBuffer());
    return { format: NITRO_ATTESTATION_FORMAT, document };
  };
}
