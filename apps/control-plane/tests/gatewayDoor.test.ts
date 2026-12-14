import { afterAll, beforeEach, describe, expect, it } from 'bun:test';

import { GATEWAY_TOKEN, callAsGateway, callRoute, signIn, signOut } from './doors';
import { gatewayAppsRoute, gatewayStatusRoute, gatewayUsageRoute } from './doors';
import { appUsageRoute, startControlPlane, stopControlPlane } from './doors';
import { OWNER_ID, createUsageEvent } from './fixtures';

let appID = '';

function readAppConfigs(token: string | null) {
  return callAsGateway(gatewayAppsRoute.GET, '/api/gateway/apps', token);
}

function reportUsage(token: string) {
  const event = createUsageEvent(appID, 'key_a', new Date().toISOString());
  return callAsGateway(gatewayUsageRoute.POST, '/api/gateway/usage', token, { events: [event] });
}

function readOwnUsageAsOwner() {
  signIn(OWNER_ID);
  return callRoute(appUsageRoute.GET, `/api/apps/${appID}/usage`, undefined, { appID });
}

function readGatewayStatusAsOwner() {
  signIn(OWNER_ID);
  return callRoute(gatewayStatusRoute.GET, '/api/gateway-status');
}

beforeEach(async () => {
  appID = await startControlPlane();
});

afterAll(stopControlPlane);

describe('the gateway door into the control plane', () => {
  it('serves every app config to a gateway holding the token and notes the contact', async () => {
    expect(await readGatewayStatusAsOwner()).toMatchObject({ data: { reachable: false } });
    signOut();
    const answer = await readAppConfigs(GATEWAY_TOKEN);
    expect(answer.status).toBe(200);
    expect(answer.data).toMatchObject([{ appID }]);
    expect(await readGatewayStatusAsOwner()).toMatchObject({ data: { reachable: true } });
  });

  it('refuses a request with no authorization header and notes no contact', async () => {
    const answer = await readAppConfigs(null);
    expect(answer).toMatchObject({ status: 401, message: 'This gateway token is not valid' });
    expect(await readGatewayStatusAsOwner()).toMatchObject({ data: { reachable: false } });
  });

  it('refuses a wrong token of the same length and a token cut short', async () => {
    const sameLength = GATEWAY_TOKEN.replace(/.$/, 'Z');
    expect((await readAppConfigs(sameLength)).status).toBe(401);
    expect((await readAppConfigs(GATEWAY_TOKEN.slice(0, -1))).status).toBe(401);
  });

  it('refuses a signed-in owner who sends no gateway token', async () => {
    signIn(OWNER_ID);
    expect((await readAppConfigs(null)).status).toBe(401);
  });

  it('refuses the gateway outright when no token is configured', async () => {
    process.env.FIDUCY_GATEWAY_TOKEN = '';
    expect(await readAppConfigs(GATEWAY_TOKEN)).toMatchObject({
      status: 503,
      message: 'Set FIDUCY_GATEWAY_TOKEN to accept the gateway'
    });
  });

  it('drops a usage batch sent with a wrong token and keeps the count at zero', async () => {
    expect((await reportUsage('gateway_token_doors_wrong')).status).toBe(401);
    expect(await readOwnUsageAsOwner()).toMatchObject({ data: { requestCount: 0 } });
  });

  it('records a usage batch sent with the right token', async () => {
    expect((await reportUsage(GATEWAY_TOKEN)).status).toBe(202);
    expect(await readOwnUsageAsOwner()).toMatchObject({ data: { requestCount: 1 } });
  });
});
