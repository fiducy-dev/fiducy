import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { acceptHandle, createProviderFetch, registerAppKey } from '@fiducy/app-share';
import { generateShareSecret, loadAppKeyring } from '@fiducy/app-share';
import type { AppKeyring } from '@fiducy/app-share';
import { APP_HALF_ROUTE } from '@fiducy/app-share/enclave';
import { REQUEST_ID_HEADER } from '@fiducy/enclave-channel';
import { VAULT_ROUTES, connectKey, createEnclaveKeySource } from '@fiducy/enclave-channel';
import {
  createRequestID,
  decodeBase64URL,
  hashEnclaveKeyForAttestation
} from '@fiducy/enclave-channel';
import { encodeBase64URL, requestTicket, sendUserHalf } from '@fiducy/enclave-channel';

import { hashSecret } from '../src/hashing';

const APP_SECRET = 'app-secret-one';
const GATEWAY_TOKEN = 'gateway-token';
const FROZEN_SECRET = 'app-secret-two';
const PAGE_ORIGIN = 'https://app.example';
const USER = { appID: 'app_1', userID: 'user_1' };
const START_MILLISECONDS = 20_000;

let gateway: Bun.Subprocess;
let enclaveAPI: ReturnType<typeof Bun.serve>;
let controlPlane: ReturnType<typeof Bun.serve>;
let gatewayURL: string;
let keyring: AppKeyring;
let attestedData = '';

beforeAll(async () => {
  keyring = await loadAppKeyring(generateShareSecret());
  enclaveAPI = Bun.serve({
    port: 0,
    fetch: async (request) => {
      attestedData = ((await request.json()) as { user_data: string }).user_data;
      return new Response('document');
    }
  });
  const app = {
    name: 'Example app',
    monthlyRequestLimitPerKey: 100,
    allowedOrigins: [PAGE_ORIGIN],
    revokedKeyIDs: []
  };
  const apps = [
    { ...app, appID: 'app_1', appSecretHash: await hashSecret(APP_SECRET) },
    { ...app, appID: 'app_2', appSecretHash: await hashSecret(FROZEN_SECRET), isFrozen: true }
  ];
  controlPlane = Bun.serve({ port: 0, fetch: () => Response.json({ data: apps }) });
  const freePort = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = freePort;
  await freePort.stop(true);
  gatewayURL = `http://localhost:${port}`;
  gateway = Bun.spawn(['bun', `${import.meta.dir}/../src/server.ts`], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      FIDUCY_CONTROL_PLANE_URL: `http://localhost:${controlPlane.port}`,
      FIDUCY_GATEWAY_TOKEN: GATEWAY_TOKEN,
      FIDUCY_ENCLAVE_API_URL: `http://localhost:${enclaveAPI.port}`,
      FIDUCY_GATEWAY_PUBLIC_URL: gatewayURL,
      FIDUCY_MASTER_KEY: encodeBase64URL(crypto.getRandomValues(new Uint8Array(32))),
      FIDUCY_MOCK_PROVIDERS: 'true',
      FIDUCY_WINDOW_ORIGIN: 'https://vault.example'
    },
    stdout: 'ignore'
  });
  while (!(await fetch(`${gatewayURL}/health`).catch(() => null))?.ok) await Bun.sleep(50);
}, START_MILLISECONDS);
afterAll(async () => {
  gateway.kill();
  await Promise.all([enclaveAPI.stop(true), controlPlane.stop(true)]);
});

function startSession(appSecret: string) {
  return fetch(`${gatewayURL}/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${appSecret}` },
    body: JSON.stringify({ userID: USER.userID, pageOrigin: PAGE_ORIGIN })
  });
}

async function sendUnreadableHalf(appSecret: string) {
  const response = await fetch(`${gatewayURL}${APP_HALF_ROUTE}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${appSecret}`, [REQUEST_ID_HEADER]: createRequestID() },
    body: 'unreadable'
  });
  return response.headers.get('x-fiducy-error');
}

describe('the gateway with three shares turned on', () => {
  it('waits until the dashboard approves the key of the app', async () => {
    const early = await startSession(APP_SECRET);
    expect(early.headers.get('x-fiducy-error')).toBe('app-key-not-approved');
    const input = { gatewayURL, appID: USER.appID, appSecret: APP_SECRET, keyring };
    const registered = await registerAppKey(input);
    if (!registered.ok) throw new Error(registered.error);
    expect(registered.value.status).toBe('pending');
    const { fingerprint } = registered.value;
    const approved = await fetch(`${gatewayURL}/apps/${USER.appID}/key`, {
      method: 'POST',
      headers: { authorization: `Bearer ${GATEWAY_TOKEN}` },
      body: JSON.stringify({ fingerprint })
    });
    expect(approved.status).toBe(200);
    expect(await registerAppKey(input)).toMatchObject({ value: { status: 'approved' } });
  });

  it('connects a key and answers a call through the running server', async () => {
    const enclaveKeys = createEnclaveKeySource({ gatewayURL });
    const connection = { gatewayURL, enclaveKeys };
    const { sessionID } = (await (await startSession(APP_SECRET)).json()).data;
    const session = { ...USER, sessionID };
    const connected = await connectKey(connection, session, 'openai', 'sk-test-key');
    if (!connected.ok) throw new Error(connected.error);
    const { recordID, handle, userShare } = connected.value;

    const method = { kind: 'recovery_code', proof: 'proof', wrappedWrappingKey: 'wrapped' };
    const finished = await fetch(`${gatewayURL}${VAULT_ROUTES.finish}`, {
      method: 'POST',
      headers: { 'x-fiducy-session-id': sessionID },
      body: JSON.stringify({ wrappedUserShare: 'wrapped', firstMethods: [method] })
    });
    expect((await finished.json()).data.ok).toBe(true);
    const issued = await requestTicket(connection, session, recordID, userShare);
    const accepted = await acceptHandle(keyring, handle, USER);
    if (!issued.ok || !accepted.ok) throw new Error('No ticket or app share');

    const requestID = createRequestID();
    const { storedShare } = accepted.value;
    const app = { gatewayURL, enclaveKeys, appSecret: APP_SECRET, keyring, storedShare };
    const providerFetch = createProviderFetch({ ...app, user: USER, requestID, rules: {} });
    const [answer, pageAnswer] = await Promise.all([
      providerFetch(`${gatewayURL}/openai/v1/chat/completions`, {
        method: 'POST',
        body: JSON.stringify({ model: 'gpt-5', messages: [] })
      }),
      sendUserHalf(connection, { ticket: issued.value.ticket, requestID, call: null })
    ]);
    expect(await answer.text()).toContain('Hello');
    expect(pageAnswer.status).toBe(200);
  });

  it('puts the hash of the enclave key into the attestation', async () => {
    await fetch(`${gatewayURL}/attestation?nonce=abc`);
    const { data } = await (await fetch(`${gatewayURL}/enclave-key`)).json();
    const publicKey = decodeBase64URL(data.publicKey) ?? new Uint8Array();
    expect(publicKey.length).toBe(1216);
    const expected = await hashEnclaveKeyForAttestation(publicKey);
    expect(attestedData).toBe(Buffer.from(expected).toString('base64'));
  });

  it('refuses a frozen app', async () => {
    expect((await startSession(FROZEN_SECRET)).status).toBe(401);
  });

  it("refuses a frozen app's half of a call before it looks inside", async () => {
    expect(await sendUnreadableHalf(APP_SECRET)).toBe('unknown-enclave-key');
    expect(await sendUnreadableHalf(FROZEN_SECRET)).toBe('app-not-recognized');
  });
});
