import { decodeBase64, hashSHA256 } from '../../src/attestation/bytes.ts';
import { SPACE_INTERMEDIATE_CERTIFICATE, SPACE_LEAF_CERTIFICATE } from './spaceCertificates.ts';
import { SPACE_LEAF_PRIVATE_KEY, SPACE_ROOT_CERTIFICATE } from './spaceCertificates.ts';

import type { Bytes } from '../../src/types.ts';
import type { TestTokenOptions } from './types.ts';

export const TEST_IMAGE_DIGEST = `sha256:${'5c'.repeat(32)}`;
export const TEST_CONFIG_MEASUREMENT = '3d'.repeat(48);
export const SPACE_ROOT_FINGERPRINT = await hashSHA256(decodeBase64(SPACE_ROOT_CERTIFICATE));

export function buildClaims(nonces: string[]): Record<string, unknown> {
  return {
    iss: 'https://confidentialcomputing.googleapis.com',
    aud: 'fiducy-attestation',
    iat: Math.floor(Date.now() / 1000),
    eat_nonce: nonces.length === 1 ? nonces[0] : nonces,
    dbgstat: 'disabled-since-boot',
    hwmodel: 'GCP_AMD_SEV',
    secboot: true,
    swname: 'CONFIDENTIAL_SPACE',
    submods: {
      confidential_space: { support_attributes: ['LATEST', 'STABLE', 'USABLE'] },
      container: {
        image_digest: TEST_IMAGE_DIGEST,
        env: { FIDUCY_ENCLAVE_CONFIG_SHA384: TEST_CONFIG_MEASUREMENT }
      },
      gce: { instance_id: '7403986201184420911' }
    }
  };
}

function encodePart(part: string | Uint8Array): string {
  return Buffer.from(part).toString('base64url');
}

export async function buildSpaceToken({
  claims,
  algorithm = 'RS256',
  certificates = [SPACE_LEAF_CERTIFICATE, SPACE_INTERMEDIATE_CERTIFICATE, SPACE_ROOT_CERTIFICATE]
}: TestTokenOptions): Promise<Bytes> {
  const parameters = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    decodeBase64(SPACE_LEAF_PRIVATE_KEY),
    parameters,
    false,
    ['sign']
  );
  const header = encodePart(JSON.stringify({ alg: algorithm, typ: 'JWT', x5c: certificates }));
  const signed = `${header}.${encodePart(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign(
    parameters,
    privateKey,
    new TextEncoder().encode(signed)
  );
  return new TextEncoder().encode(`${signed}.${encodePart(new Uint8Array(signature))}`);
}
