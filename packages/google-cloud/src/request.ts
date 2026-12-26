import type { GoogleRequestOptions, GoogleResponse } from './types.ts';

const QUANTUM_SAFE_KEY_EXCHANGE = 'X25519MLKEM768';
const TIMEOUT_MILLISECONDS = 5_000;

export async function postToGoogle(
  url: string,
  body: Record<string, unknown>,
  { certificateAuthority, accessToken }: GoogleRequestOptions = {}
): Promise<GoogleResponse> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS),
    tls: { ecdhCurve: QUANTUM_SAFE_KEY_EXCHANGE, ca: certificateAuthority }
  } as RequestInit);
  const answer: unknown = await response.json().catch(() => null);
  const isObject = typeof answer === 'object' && answer !== null;
  return { status: response.status, body: isObject ? (answer as Record<string, unknown>) : {} };
}
