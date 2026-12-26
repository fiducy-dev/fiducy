import { describe, expect, it } from 'bun:test';

import { decodeBase64, encodeHex } from '../../src/attestation/bytes.ts';
import { encodeUserDataNonce } from '../../src/attestation/confidentialSpace.ts';
import { measureConfidentialSpaceImage } from '../../src/attestation/confidentialSpace.ts';
import { verifyConfidentialSpaceToken } from '../../src/attestation/confidentialSpace.ts';
import { GOOGLE_CONFIDENTIAL_SPACE_ROOT_FINGERPRINT } from '../../src/attestation/constants.ts';
import { verifyGatewayWithRoot } from '../../src/attestation/gateway.ts';
import { TEST_PCR0, TEST_ROOT_FINGERPRINT, buildDocument } from './buildDocument.ts';
import { SPACE_ROOT_FINGERPRINT, TEST_CONFIG_MEASUREMENT } from './buildSpaceToken.ts';
import { TEST_IMAGE_DIGEST, buildClaims, buildSpaceToken } from './buildSpaceToken.ts';
import { SPACE_INTERMEDIATE_CERTIFICATE, SPACE_LEAF_CERTIFICATE } from './spaceCertificates.ts';

const NONCE = 'a1'.repeat(32);
const USER_DATA = new Uint8Array(32).fill(9);
const IMAGE_MEASUREMENT = await measureConfidentialSpaceImage(TEST_IMAGE_DIGEST);

function verify(document: Uint8Array<ArrayBuffer>, root = SPACE_ROOT_FINGERPRINT) {
  const input = {
    document,
    nonce: new TextEncoder().encode(NONCE),
    expectedPCR0s: [IMAGE_MEASUREMENT],
    expectedPCR16s: [TEST_CONFIG_MEASUREMENT]
  };
  return verifyConfidentialSpaceToken(input, root);
}

async function verifyChangedClaims(change: (claims: Record<string, unknown>) => void) {
  const claims = structuredClone(buildClaims([NONCE]));
  change(claims);
  return verify(await buildSpaceToken({ claims }));
}

function readContainer(claims: Record<string, unknown>): Record<string, unknown> {
  return (claims.submods as Record<string, Record<string, unknown>>).container ?? {};
}

describe('checking a Confidential Space token', () => {
  it('accepts the pinned image and config and returns the bound data', async () => {
    const claims = buildClaims([NONCE, encodeUserDataNonce(USER_DATA)]);
    const result = await verify(await buildSpaceToken({ claims }));
    if (!result.ok) throw new Error(result.error);
    expect(encodeHex(result.value.userData ?? new Uint8Array())).toBe(encodeHex(USER_DATA));
    expect(result.value.pcr16).toBe(TEST_CONFIG_MEASUREMENT);
    expect(encodeUserDataNonce(USER_DATA).length).toBeLessThanOrEqual(74);
  });

  it('refuses another image and another config', async () => {
    const image = await verifyChangedClaims((claims) => {
      readContainer(claims).image_digest = `sha256:${'00'.repeat(32)}`;
    });
    expect(image).toEqual({ ok: false, error: 'unexpected_pcr0' });
    const config = await verifyChangedClaims((claims) => {
      readContainer(claims).env = { FIDUCY_ENCLAVE_CONFIG_SHA384: '00'.repeat(48) };
    });
    expect(config).toEqual({ ok: false, error: 'unexpected_pcr16' });
  });

  it('refuses a debug machine, an ordinary machine and an unhardened system', async () => {
    const debug = await verifyChangedClaims((claims) => {
      claims.dbgstat = 'enabled';
    });
    expect(debug).toEqual({ ok: false, error: 'debug_mode_enclave' });
    const changes: Array<[string, unknown]> = [
      ['swname', 'GCE'],
      ['hwmodel', 'GCP_SHIELDED_VM'],
      ['secboot', false],
      ['submods', { ...(buildClaims([NONCE]).submods as object), confidential_space: {} }]
    ];
    for (const [name, value] of changes) {
      const result = await verifyChangedClaims((claims) => {
        claims[name] = value;
      });
      expect(result).toEqual({ ok: false, error: 'unprotected_machine' });
    }
  });

  it('refuses a replayed token and one made for another service', async () => {
    const replayed = await verifyChangedClaims((claims) => {
      claims.eat_nonce = 'b2'.repeat(32);
    });
    expect(replayed).toEqual({ ok: false, error: 'nonce_mismatch' });
    const other = await verifyChangedClaims((claims) => {
      claims.aud = 'https://sts.googleapis.com';
    });
    expect(other).toEqual({ ok: false, error: 'malformed_document' });
  });

  it('refuses two values for the bound data', async () => {
    const nonces = [NONCE, encodeUserDataNonce(USER_DATA), encodeUserDataNonce(new Uint8Array(32))];
    const result = await verify(await buildSpaceToken({ claims: buildClaims(nonces) }));
    expect(result).toEqual({ ok: false, error: 'malformed_document' });
  });

  it('refuses a changed token, an unsigned one and a broken one', async () => {
    const token = new TextDecoder().decode(
      await buildSpaceToken({ claims: buildClaims(['c3'.repeat(32)]) })
    );
    const [header, , signature] = token.split('.');
    const claims = Buffer.from(JSON.stringify(buildClaims([NONCE]))).toString('base64url');
    const changed = new TextEncoder().encode(`${header}.${claims}.${signature}`);
    expect(await verify(changed)).toEqual({ ok: false, error: 'invalid_signature' });
    const unsigned = await buildSpaceToken({ claims: buildClaims([NONCE]), algorithm: 'none' });
    expect(await verify(unsigned)).toEqual({ ok: false, error: 'unsupported_algorithm' });
    const broken = new TextEncoder().encode('a.b.c');
    expect(await verify(broken)).toEqual({ ok: false, error: 'malformed_document' });
  });

  it('trusts only the real root unless a test names another', async () => {
    const claims = buildClaims([NONCE]);
    const token = await buildSpaceToken({ claims });
    expect(await verify(token, GOOGLE_CONFIDENTIAL_SPACE_ROOT_FINGERPRINT)).toEqual({
      ok: false,
      error: 'untrusted_certificate_chain'
    });
    const certificates = [SPACE_LEAF_CERTIFICATE, SPACE_INTERMEDIATE_CERTIFICATE];
    const short = await buildSpaceToken({ claims, certificates });
    expect(await verify(short)).toEqual({ ok: false, error: 'untrusted_certificate_chain' });
  });
});

describe('verifying a gateway on either cloud', () => {
  const answer = (format: string, document: Uint8Array) =>
    Response.json({ data: { format, document: Buffer.from(document).toString('base64') } });
  const check = (enclavePCR0: string, fetch: (url: string) => Promise<Response>) =>
    verifyGatewayWithRoot(
      {
        gatewayURL: 'https://gateway.notesapp.dev',
        enclavePCR0,
        enclavePCR16: TEST_CONFIG_MEASUREMENT,
        fetch
      },
      TEST_ROOT_FINGERPRINT,
      SPACE_ROOT_FINGERPRINT
    );
  const readNonce = (url: string) => new URL(url).searchParams.get('nonce') ?? '';

  it('accepts a token that answers its own nonce', async () => {
    const result = await check(IMAGE_MEASUREMENT, async (url) =>
      answer(
        'google-confidential-space-pki',
        await buildSpaceToken({ claims: buildClaims([readNonce(url)]) })
      )
    );
    expect(result.ok).toBe(true);
  });

  it('refuses a genuine enclave of one cloud when the other cloud is pinned', async () => {
    const space = await check(TEST_PCR0, async (url) =>
      answer(
        'google-confidential-space-pki',
        await buildSpaceToken({ claims: buildClaims([readNonce(url)]) })
      )
    );
    expect(space).toEqual({ ok: false, error: 'unexpected_pcr0' });
    const nitro = await check(IMAGE_MEASUREMENT, async (url) =>
      answer(
        'aws-nitro-cbor',
        await buildDocument({ nonce: new TextEncoder().encode(readNonce(url)) })
      )
    );
    expect(nitro).toEqual({ ok: false, error: 'unexpected_pcr0' });
  });

  it('carries the real Google root it pins', async () => {
    const certificate = await Bun.file(
      new URL('./googleConfidentialSpaceRoot.txt', import.meta.url)
    ).text();
    const hash = await crypto.subtle.digest('SHA-256', decodeBase64(certificate.trim()));
    expect(encodeHex(new Uint8Array(hash))).toBe(GOOGLE_CONFIDENTIAL_SPACE_ROOT_FINGERPRINT);
  });
});
