import { beforeAll, describe, expect, it } from 'bun:test';

import { parseHandle } from '@fiducy/core';
import { SAMPLE_API_KEY, startMockProvider } from '@fiducy/testing';
import { startGatewayProcess } from './gatewayProcess';
import { DESK_APP } from './harness';

import type { AppRegistration } from '../src/types';

const SECRET_SLICE_LENGTH = 16;
const IMPORTED_API_KEY = 'sk-ant-api03-Qm7Xr1Tn8Lb5Vc3Hj6Ps0Ue4Yi9Oa2Rd7Fg1Kd8Pz';

const importingApp: AppRegistration = { ...DESK_APP, allowKeyImport: true };

const recordKeepingApp: AppRegistration = {
  appID: 'app_recordkeeper',
  name: 'Recordkeeper',
  appSecret: 'app_sk_recordkeeper_6Hc3Bk8Pz1Ys5Ue',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: [],
  recordStorage: 'app'
};

const meteredApp: AppRegistration = {
  appID: 'app_meterwise',
  name: 'Meterwise',
  appSecret: 'app_sk_meterwise_1Kp4Lz5Ub2Qw8Ym',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: [],
  spendLimits: { dailyDollarLimitPerKey: 5 }
};

const LOGGED_APPS = [importingApp, recordKeepingApp, meteredApp];

async function callGateway(gatewayURL: string, path: string, init: RequestInit) {
  const response = await fetch(`${gatewayURL}${path}`, init);
  return { status: response.status, body: await response.text() };
}

function postJSON(appSecret: string | null, handle: string | null, body: string, record?: string) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (appSecret) headers.set('authorization', `Bearer ${appSecret}`);
  if (handle) headers.set('x-key-handle', handle);
  if (record) headers.set('x-key-record', record);
  return { method: 'POST', headers, body };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function storeKey(gatewayURL: string, appID: string) {
  const body = JSON.stringify({ appID, apiKey: SAMPLE_API_KEY });
  const stored = await callGateway(gatewayURL, '/keys', postJSON(null, null, body));
  const parsed: unknown = JSON.parse(stored.body);
  const data = isObject(parsed) && isObject(parsed.data) ? parsed.data : null;
  if (typeof data?.handle !== 'string') throw new Error(`No handle came back: ${stored.body}`);
  return { status: stored.status, handle: data.handle, record: data.record };
}

function tamperRecord(record: unknown) {
  if (!isObject(record) || typeof record.ciphertext !== 'string')
    throw new Error('The app did not get its key record back');
  const flipped = record.ciphertext.startsWith('A') ? 'B' : 'A';
  const tampered = { ...record, ciphertext: `${flipped}${record.ciphertext.slice(1)}` };
  return Buffer.from(JSON.stringify(tampered)).toString('base64url');
}

function readHandle(handle: string) {
  const parsed = parseHandle(handle);
  if (!parsed.ok) throw new Error(`The gateway returned a malformed handle: ${handle}`);
  return {
    keyID: parsed.value.keyID,
    secret: Buffer.from(parsed.value.shareA).toString('base64url')
  };
}

const CHAT_PATH = '/openai/v1/chat/completions';
const CHAT_BODY = JSON.stringify({ model: 'gpt-4o-mini', messages: [] });
const STREAM_BODY = JSON.stringify({ model: 'gpt-4o-mini', messages: [], stream: true });
const MESSAGES_BODY = JSON.stringify({ model: 'claude-sonnet-4-5', max_tokens: 64, stream: true });
const MALFORMED_BODY = `{"appID":"${DESK_APP.appID}","apiKey":"${SAMPLE_API_KEY}"`;

async function driveKeyPaths(gatewayURL: string) {
  const desk = await storeKey(gatewayURL, importingApp.appID);
  const kept = await storeKey(gatewayURL, recordKeepingApp.appID);
  const metered = await storeKey(gatewayURL, meteredApp.appID);
  const callProvider = (app: AppRegistration, handle: string, body: string, record?: string) =>
    callGateway(gatewayURL, CHAT_PATH, postJSON(app.appSecret, handle, body, record));
  const deskCall = (path: string, body: string) =>
    callGateway(gatewayURL, path, postJSON(importingApp.appSecret, desk.handle, body));
  const statuses = {
    addKey: [desk.status, kept.status, metered.status],
    call: (await deskCall(CHAT_PATH, CHAT_BODY)).status,
    streamingCall: (await deskCall(CHAT_PATH, STREAM_BODY)).status,
    anthropicStream: (await deskCall('/anthropic/v1/messages', MESSAGES_BODY)).status,
    providerErrorRepeatingKey: (await deskCall('/openai/v1/invalid-key', CHAT_BODY)).status,
    malformedKeyBody: (await callGateway(gatewayURL, '/keys', postJSON(null, null, MALFORMED_BODY)))
      .status,
    malformedMeteredBody: (await callProvider(meteredApp, metered.handle, MALFORMED_BODY)).status,
    keySentAsHandle: (await callProvider(importingApp, SAMPLE_API_KEY, CHAT_BODY)).status,
    tamperedRecord: (
      await callProvider(recordKeepingApp, kept.handle, CHAT_BODY, tamperRecord(kept.record))
    ).status,
    importKeys: (
      await callGateway(
        gatewayURL,
        '/keys/import',
        postJSON(importingApp.appSecret, null, JSON.stringify({ apiKeys: [IMPORTED_API_KEY] }))
      )
    ).status,
    revokeKey: (
      await callGateway(gatewayURL, `/keys/${readHandle(desk.handle).keyID}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${importingApp.appSecret}` }
      })
    ).status
  };
  return { statuses, handles: [desk.handle, kept.handle, metered.handle] };
}

async function driveUnreachableProvider(gatewayURL: string) {
  const stored = await storeKey(gatewayURL, importingApp.appID);
  const called = await callGateway(
    gatewayURL,
    CHAT_PATH,
    postJSON(importingApp.appSecret, stored.handle, CHAT_BODY)
  );
  return { status: called.status, handle: stored.handle };
}

function encodeSecret(secret: string) {
  return [
    secret,
    Buffer.from(secret).toString('base64'),
    Buffer.from(secret).toString('base64url'),
    encodeURIComponent(secret)
  ];
}

function sliceSecret(encoded: string) {
  const sliceCount = Math.max(1, encoded.length - SECRET_SLICE_LENGTH + 1);
  return Array.from({ length: sliceCount }, (_, start) =>
    encoded.slice(start, start + SECRET_SLICE_LENGTH)
  );
}

function findSecrets(logs: string, secrets: string[]) {
  return secrets.filter((secret) =>
    encodeSecret(secret)
      .flatMap(sliceSecret)
      .some((slice) => logs.includes(slice))
  );
}

let logs = '';
let unreachableLogs = '';
let drive: Awaited<ReturnType<typeof driveKeyPaths>>;
let unreachable: Awaited<ReturnType<typeof driveUnreachableProvider>>;

beforeAll(async () => {
  const mockProvider = startMockProvider();
  const gateway = await startGatewayProcess(LOGGED_APPS, mockProvider.baseURL);
  drive = await driveKeyPaths(gateway.gatewayURL);
  logs = await gateway.stop();
  mockProvider.server.stop(true);

  const closedProvider = Bun.serve({ port: 0, fetch: () => new Response(null) });
  closedProvider.stop(true);
  const offlineGateway = await startGatewayProcess(LOGGED_APPS, `${closedProvider.url}`);
  unreachable = await driveUnreachableProvider(offlineGateway.gatewayURL);
  unreachableLogs = await offlineGateway.stop();
}, 30000);

describe('a real gateway process', () => {
  it('answers every key path with the status a user would see', () => {
    expect({ ...drive.statuses, unreachableProvider: unreachable.status }).toEqual({
      addKey: [201, 201, 201],
      call: 200,
      streamingCall: 200,
      anthropicStream: 200,
      providerErrorRepeatingKey: 401,
      malformedKeyBody: 400,
      malformedMeteredBody: 400,
      keySentAsHandle: 400,
      tamperedRecord: 403,
      importKeys: 201,
      revokeKey: 200,
      unreachableProvider: 502
    });
  });

  it('prints to the output the test reads', () => {
    expect(logs).toContain('Gateway listening on');
    expect(unreachableLogs).toContain('Provider request failed');
  });

  it('never logs a provider key, in plain text or encoded', () => {
    const keys = [SAMPLE_API_KEY, IMPORTED_API_KEY];
    expect(findSecrets(`${logs}${unreachableLogs}`, keys)).toEqual([]);
  });

  it('never logs the secret part of a handle or an app secret', () => {
    const handleSecrets = [...drive.handles, unreachable.handle].map(
      (handle) => readHandle(handle).secret
    );
    const appSecrets = LOGGED_APPS.map((app) => app.appSecret);
    expect(findSecrets(`${logs}${unreachableLogs}`, [...handleSecrets, ...appSecrets])).toEqual([]);
  });
});
