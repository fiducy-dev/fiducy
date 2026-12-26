import type { AttestationTokenInput } from './types.ts';

export const LAUNCHER_SOCKET_PATH = '/run/container_launcher/teeserver.sock';

const IDENTITY_TOKEN_PATH = '/run/container_launcher/attestation_verifier_claims_token';
const TOKEN_URL = 'http://localhost/v1/token';
const TIMEOUT_MILLISECONDS = 5_000;

export async function readLauncherIdentityToken(path = IDENTITY_TOKEN_PATH): Promise<string> {
  return (await Bun.file(path).text()).trim();
}

export async function requestAttestationToken({
  audience,
  nonces,
  socketPath = LAUNCHER_SOCKET_PATH
}: AttestationTokenInput): Promise<string | null> {
  const response = await fetch(TOKEN_URL, {
    unix: socketPath,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audience, nonces, token_type: 'PKI' }),
    signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS)
  });
  return response.ok ? (await response.text()).trim() : null;
}
