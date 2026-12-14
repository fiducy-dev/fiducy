import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { parseHandle } from '@fiducy/core';
import { SAMPLE_API_KEY } from '@fiducy/testing';
import { CHAT_APP, startGatewayHarness } from './harness';

const FOREIGN_ORIGIN_MESSAGE = 'Keys can only be added through the key widget';
const APP_SITE = CHAT_APP.allowedOrigins[0];

if (APP_SITE === undefined) throw new Error('The harness app needs one allowed origin');

let harness: Awaited<ReturnType<typeof startGatewayHarness>>;

beforeAll(async () => {
  harness = await startGatewayHarness();
});

afterAll(() => harness.stop());

function postKeyFrom(origin: string, appID = CHAT_APP.appID) {
  return harness.storeKey(appID, SAMPLE_API_KEY, { origin });
}

describe('adding a key from a page', () => {
  it('accepts the widget served by the gateway itself and seals the key', async () => {
    const stored = await postKeyFrom(harness.gatewayURL);
    expect(stored.status).toBe(201);
    const parsed = parseHandle(stored.body.data.handle);
    if (!parsed.ok) throw new Error('Expected a valid handle');
    const record = await harness.keyStore.findRecord(parsed.value.keyID);
    expect(record?.appID).toBe(CHAT_APP.appID);
  });

  it('refuses the site of the app itself, where a stolen appID would be used', async () => {
    const refused = await postKeyFrom(APP_SITE);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ data: null, message: FOREIGN_ORIGIN_MESSAGE });
  });

  it('refuses an unrelated site', async () => {
    const refused = await postKeyFrom('https://mallory.example');
    expect(refused.status).toBe(403);
    expect(refused.body.message).toBe(FOREIGN_ORIGIN_MESSAGE);
  });

  it('refuses the same host on another port', async () => {
    const otherPort = new URL(harness.gatewayURL);
    otherPort.port = String(Number(otherPort.port) + 1);
    const refused = await postKeyFrom(otherPort.origin);
    expect(refused.status).toBe(403);
  });

  it('refuses the opaque origin a sandboxed frame sends', async () => {
    const refused = await postKeyFrom('null');
    expect(refused.status).toBe(403);
  });

  it('refuses a foreign origin before saying whether the app exists', async () => {
    const refused = await postKeyFrom('https://mallory.example', 'app_unknown');
    expect(refused.status).toBe(403);
    expect((await postKeyFrom(harness.gatewayURL, 'app_unknown')).status).toBe(404);
  });
});
