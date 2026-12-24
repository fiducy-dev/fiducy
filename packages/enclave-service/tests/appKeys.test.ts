import { afterEach, beforeEach, describe, expect } from 'bun:test';
import { it, setSystemTime } from 'bun:test';

import { exportAppPublicKey, generateShareSecret, loadAppKeyring } from '@fiducy/app-share';
import { registerAppKey } from '@fiducy/app-share';
import type { AppKeyring } from '@fiducy/app-share';
import { connectKey, createKeyFingerprint } from '@fiducy/enclave-channel';

import { API_KEY, APP_SECRET, DASHBOARD_TOKEN, OTHER_APP_SECRET, USER } from './testService.ts';
import { readCode, startTestService } from './testService.ts';

const APPROVED_ITEM = JSON.stringify(['app-key-approved', USER.appID]);
const PENDING_ITEM = JSON.stringify(['app-key-pending', USER.appID]);
const SECRET_ITEM = JSON.stringify(['app-key-check-secret']);
const SIX_MINUTES = 6 * 60 * 1000;

let service: Awaited<ReturnType<typeof startTestService>>;

beforeEach(async () => {
  service = await startTestService();
});
afterEach(async () => {
  setSystemTime();
  await service.stop();
});

function register(keyring: AppKeyring, change: { appID?: string; appSecret?: string } = {}) {
  const { gatewayURL } = service.connection;
  return registerAppKey({
    gatewayURL,
    appID: USER.appID,
    appSecret: APP_SECRET,
    keyring,
    ...change
  });
}

function askDashboard(fingerprint?: string, token = DASHBOARD_TOKEN, appID = USER.appID) {
  return fetch(`${service.connection.gatewayURL}/apps/${appID}/key`, {
    method: fingerprint === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}` },
    ...(fingerprint !== undefined && { body: JSON.stringify({ fingerprint }) })
  });
}

function post(route: string, body: object, appSecret = APP_SECRET) {
  return fetch(`${service.connection.gatewayURL}${route}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${appSecret}` },
    body: JSON.stringify(body)
  });
}

async function swapItem(key: string, value: string) {
  await service.vault.records.take(key);
  await service.vault.records.create(key, value);
}

const createKeyring = () => loadAppKeyring(generateShareSecret());

describe('registering the key of an app', () => {
  it('says approved for the key it already trusts', async () => {
    const fingerprint = await createKeyFingerprint(service.keyring.current.publicKey);
    const expected = { ok: true, value: { status: 'approved', fingerprint } };
    expect(await register(service.keyring)).toEqual(expected as never);
  });

  it('waits for the owner the first time, and connects keys only after that', async () => {
    const keyring = await createKeyring();
    const other = { appID: 'app_2', appSecret: OTHER_APP_SECRET };
    const input = { userID: USER.userID, recordID: null };
    const registered = await register(keyring, other);
    if (!registered.ok) throw new Error(registered.error);
    expect(registered.value.status).toBe('pending');
    expect(readCode(await service.requestSession(input, OTHER_APP_SECRET))).toBe(
      'app-key-not-approved'
    );

    const { data } = await (await askDashboard(undefined, DASHBOARD_TOKEN, 'app_2')).json();
    expect(data.approved).toBeNull();
    expect(data.pending.fingerprint).toBe(registered.value.fingerprint);
    const { fingerprint } = registered.value;
    expect((await askDashboard(fingerprint, DASHBOARD_TOKEN, 'app_2')).status).toBe(200);
    expect((await service.requestSession(input, OTHER_APP_SECRET)).status).toBe(200);
  });

  it('changes the key at once when the server holds both', async () => {
    const [newSecret, oldSecret] = [generateShareSecret(), generateShareSecret()];
    const old = await loadAppKeyring(oldSecret);
    const first = await register(old);
    if (!first.ok) throw new Error(first.error);
    await askDashboard(first.value.fingerprint);
    const both = await loadAppKeyring(newSecret, [oldSecret]);
    expect(await register(both)).toMatchObject({ ok: true, value: { status: 'approved' } });
    expect(await register(old)).toMatchObject({ ok: true, value: { status: 'pending' } });
  });

  it('keeps the old key while a new one without proof of the old one waits', async () => {
    const thief = await createKeyring();
    expect(await register(thief)).toMatchObject({ ok: true, value: { status: 'pending' } });
    const { handle } = await service.connect();
    expect((await service.acceptHandle(handle)).ok).toBe(true);
  });

  it('refuses a wrong answer, the token of another app and a changed token', async () => {
    const publicKey = exportAppPublicKey(await createKeyring());
    const { data } = await (await post('/app-key/challenge', { publicKey })).json();
    const answers = { token: data.token, newKeyAnswer: 'AAAA', currentKeyAnswer: null };
    expect(readCode(await post('/app-key', answers))).toBe('app-key-not-proven');
    expect(readCode(await post('/app-key', answers, OTHER_APP_SECRET))).toBe('app-key-not-proven');
    const changed = { ...answers, token: `x${data.token}` };
    expect(readCode(await post('/app-key', changed))).toBe('app-key-not-proven');
    expect(readCode(await post('/app-key/challenge', { publicKey: 'AAAA' }))).toBe('malformed');
    expect(readCode(await post('/app-key/challenge', { publicKey }, 'wrong'))).toBe(
      'app-not-recognized'
    );
  });

  it('refuses the right answer after five minutes', async () => {
    const start = Date.now();
    const realFetch = globalThis.fetch;
    const lateFetch = async (...input: Parameters<typeof fetch>) => {
      if (String(input[0]).endsWith('/app-key')) setSystemTime(start + SIX_MINUTES);
      return realFetch(...input);
    };
    globalThis.fetch = lateFetch as typeof fetch;
    try {
      const registered = await register(await createKeyring());
      expect(registered).toEqual({ ok: false, error: 'app-key-not-proven' });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('approving the key of an app', () => {
  it('approves only the fingerprint the owner saw, and only for the dashboard', async () => {
    const first = await register(await createKeyring());
    const second = await register(await createKeyring());
    if (!first.ok || !second.ok) throw new Error('Not registered');
    expect(readCode(await askDashboard(first.value.fingerprint))).toBe('app-key-changed');
    expect(readCode(await askDashboard(second.value.fingerprint, APP_SECRET))).toBe(
      'dashboard-not-recognized'
    );
    expect((await askDashboard(second.value.fingerprint)).status).toBe(200);
    expect(readCode(await askDashboard(second.value.fingerprint))).toBe('app-key-changed');
  });
});

describe('a key swapped in the database', () => {
  it('never receives an app share', async () => {
    const thief = exportAppPublicKey(await createKeyring());
    const session = await service.startSession();
    const stored = JSON.parse((await service.vault.records.read(APPROVED_ITEM)) ?? '');
    stored.appKey.publicKey = thief;
    await swapItem(APPROVED_ITEM, JSON.stringify(stored));
    const connected = await connectKey(service.connection, session, 'openai', API_KEY);
    expect(connected).toEqual({ ok: false, error: 'app-key-not-approved' });
  });

  it('cannot be a waiting key, or the approved key of another app', async () => {
    await register(await createKeyring());
    const session = await service.startSession();
    const approved = (await service.vault.records.read(APPROVED_ITEM)) ?? '';
    await swapItem(APPROVED_ITEM, (await service.vault.records.read(PENDING_ITEM)) ?? '');
    const connected = await connectKey(service.connection, session, 'openai', API_KEY);
    expect(connected).toEqual({ ok: false, error: 'app-key-not-approved' });
    await swapItem(JSON.stringify(['app-key-approved', 'app_2']), approved);
    const input = { userID: USER.userID, recordID: null };
    const answer = await service.requestSession(input, OTHER_APP_SECRET);
    expect(readCode(answer)).toBe('app-key-not-approved');
  });

  it('is refused when the secret of the check was replaced', async () => {
    await swapItem(SECRET_ITEM, 'AAAA');
    await service.restart();
    const input = { userID: USER.userID, recordID: null };
    expect(readCode(await service.requestSession(input))).toBe('key-service-unavailable');
  });
});
