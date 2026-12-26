import { postToGoogle } from './request.ts';
import type { AccessToken, GoogleKeyServiceOptions } from './types.ts';

const TOKEN_ENDPOINT = 'https://sts.googleapis.com';
const RENEW_EARLY_MILLISECONDS = 5 * 60 * 1000;

export function createAccessTokenSource({
  identityProvider,
  readIdentityToken,
  tokenEndpoint = TOKEN_ENDPOINT,
  certificateAuthority
}: GoogleKeyServiceOptions): () => Promise<string> {
  let pending: Promise<AccessToken> | null = null;

  const exchange = async (): Promise<AccessToken> => {
    const { status, body } = await postToGoogle(
      `${tokenEndpoint}/v1/token`,
      {
        audience: `//iam.googleapis.com/${identityProvider}`,
        grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
        requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
        subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
        subjectToken: await readIdentityToken(),
        scope: 'https://www.googleapis.com/auth/cloudkms'
      },
      { certificateAuthority }
    );
    const { access_token: value, expires_in: lifetimeSeconds } = body;
    if (status !== 200 || typeof value !== 'string') {
      throw new Error(`Google refused this enclave's identity (status ${status})`);
    }
    return { value, expiresAt: Date.now() + Number(lifetimeSeconds ?? 0) * 1000 };
  };

  return async () => {
    const attempt = pending;
    const current = await attempt?.catch(() => null);
    if (current && current.expiresAt - RENEW_EARLY_MILLISECONDS > Date.now()) return current.value;
    if (pending === attempt) pending = exchange();
    return (await (pending as Promise<AccessToken>)).value;
  };
}
