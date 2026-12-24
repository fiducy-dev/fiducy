import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { APP_HALF_ROUTE } from '@fiducy/app-share/enclave';
import { APP_KEY_CHALLENGE_ROUTE, APP_KEY_ROUTE, CONNECT_ROUTE } from '@fiducy/enclave-channel';
import { ENCLAVE_KEY_ROUTE, SESSIONS_ROUTE, SESSION_ROUTE } from '@fiducy/enclave-channel';
import { TICKET_ROUTE, USER_HALF_ROUTE, VAULT_ROUTES } from '@fiducy/enclave-channel';
import { encodeBase64URL } from '@fiducy/enclave-channel';

import { createGatewayFromEnvironment } from '../src/environment';

const THREE_SHARE_REQUESTS = [
  ['GET', ENCLAVE_KEY_ROUTE],
  ['GET', '/apps/app_1/key'],
  ['POST', '/apps/app_1/key'],
  ['DELETE', `/tickets/${'a'.repeat(22)}`],
  ...[SESSIONS_ROUTE, SESSION_ROUTE, CONNECT_ROUTE, TICKET_ROUTE].map((route) => ['POST', route]),
  ...[USER_HALF_ROUTE, APP_HALF_ROUTE].map((route) => ['POST', route]),
  ...[APP_KEY_ROUTE, APP_KEY_CHALLENGE_ROUTE].map((route) => ['POST', route]),
  ...Object.values(VAULT_ROUTES).map((route) => ['POST', route])
];

describe('the gateway with three shares turned off', () => {
  const { FIDUCY_MASTER_KEY: previousMasterKey } = process.env;
  beforeAll(() => {
    process.env.FIDUCY_MASTER_KEY = encodeBase64URL(crypto.getRandomValues(new Uint8Array(32)));
  });
  afterAll(() => {
    if (previousMasterKey === undefined) Reflect.deleteProperty(process.env, 'FIDUCY_MASTER_KEY');
    else process.env.FIDUCY_MASTER_KEY = previousMasterKey;
  });

  it('answers none of the three-share routes', async () => {
    const { handleRequest } = await createGatewayFromEnvironment();
    for (const [method, route] of THREE_SHARE_REQUESTS) {
      const response = await handleRequest(new Request(`http://localhost${route}`, { method }));
      expect([method, route, response.status]).toEqual([method, route, 404]);
    }
  });
});
