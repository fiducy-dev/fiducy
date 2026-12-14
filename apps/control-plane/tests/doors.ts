import { mock } from 'bun:test';

import { invokeAPIRouteEndpoint } from '@farm.js/core/api';
import { initStorage, memoryStorage } from '@farm.js/core/storage';

import { CONTROL_STORAGE_MOUNT } from '../src/lib/constants';
import { CHAT_SETTINGS, OWNER_ID } from './fixtures';

export const GATEWAY_TOKEN = 'gateway_token_doors_5Qv8Rm2Yx4';
export const SIGN_IN_MESSAGE = 'Sign in to manage your apps';

const caller: { userID: string | null; signedInAt: Date | null } = {
  userID: null,
  signedInAt: null
};

mock.module('@farm.js/auth/server', () => ({
  auth: {
    user: async () => (caller.userID === null ? null : { id: caller.userID }),
    session: async () =>
      caller.userID === null || caller.signedInAt === null
        ? null
        : { user: { id: caller.userID }, session: { createdAt: caller.signedInAt } }
  }
}));

export const appsRoute = await import('../src/app/api/apps/route');
export const appRoute = await import('../src/app/api/apps/[appID]/route');
export const appKeysRoute = await import('../src/app/api/apps/[appID]/keys/route');
export const appUsageRoute = await import('../src/app/api/apps/[appID]/usage/route');
export const gatewayAppsRoute = await import('../src/app/api/gateway/apps/route');
export const gatewayUsageRoute = await import('../src/app/api/gateway/usage/route');
export const gatewayStatusRoute = await import('../src/app/api/gateway-status/route');

const { createApp } = await import('../src/lib/appService');
const { getControlStore } = await import('../src/lib/storage');

export function signIn(userID: string, signedInAt = new Date()) {
  caller.userID = userID;
  caller.signedInAt = signedInAt;
}

export function signOut() {
  caller.userID = null;
  caller.signedInAt = null;
}

const originalGatewayToken = process.env.FIDUCY_GATEWAY_TOKEN;
const originalGatewayURL = process.env.FIDUCY_GATEWAY_URL;

let stubGateway: ReturnType<typeof Bun.serve> | null = null;

function setEnvironmentValue(name: string, value: string | undefined) {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

export async function startControlPlane() {
  stubGateway ??= Bun.serve({ port: 0, fetch: () => Response.json({}) });
  await initStorage({ mounts: { [CONTROL_STORAGE_MOUNT]: memoryStorage() } });
  const created = await createApp(getControlStore(), OWNER_ID, CHAT_SETTINGS);
  process.env.FIDUCY_GATEWAY_TOKEN = GATEWAY_TOKEN;
  process.env.FIDUCY_GATEWAY_URL = `http://localhost:${stubGateway.port}`;
  signOut();
  return created.app.appID;
}

export function stopControlPlane() {
  stubGateway?.stop(true);
  stubGateway = null;
  setEnvironmentValue('FIDUCY_GATEWAY_TOKEN', originalGatewayToken);
  setEnvironmentValue('FIDUCY_GATEWAY_URL', originalGatewayURL);
  signOut();
}

export async function callRoute(
  endpoint: unknown,
  path: string,
  init?: RequestInit,
  params?: Record<string, string>
) {
  const request = new Request(`http://control${path}`, init);
  const response = await invokeAPIRouteEndpoint(endpoint, request, params);
  const body: unknown = await response.json();
  if (body === null || typeof body !== 'object' || !('data' in body) || !('message' in body)) {
    throw new Error('The control plane answered without a data and message pair');
  }
  return { status: response.status, data: body.data, message: body.message };
}

export function callAsGateway(
  endpoint: unknown,
  path: string,
  token: string | null,
  body?: unknown
) {
  return callRoute(endpoint, path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}
