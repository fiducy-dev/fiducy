import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { CHAT_APP, startGatewayHarness } from './harness';

const ALLOWED_SITE = CHAT_APP.allowedOrigins[0];

if (ALLOWED_SITE === undefined) throw new Error('The harness app needs one allowed origin');

let harness: Awaited<ReturnType<typeof startGatewayHarness>>;

beforeAll(async () => {
  harness = await startGatewayHarness();
});

afterAll(() => harness.stop());

function requestWidget(appID: string, parentOrigin: string) {
  const query = `app=${encodeURIComponent(appID)}&origin=${encodeURIComponent(parentOrigin)}`;
  return fetch(`${harness.gatewayURL}/widget?${query}`);
}

describe('which site the gateway renders the key widget for', () => {
  it('refuses a site the app did not allow', async () => {
    const response = await requestWidget(CHAT_APP.appID, 'https://mallory.example');
    expect(response.status).toBe(403);
    expect(await response.text()).toBe('This site is not allowed to embed the key widget');
  });

  it('refuses an app it does not know', async () => {
    const response = await requestWidget('app_unknown', ALLOWED_SITE);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('This app is not registered');
  });

  it('refuses a site that asks for no parent origin at all', async () => {
    const response = await fetch(`${harness.gatewayURL}/widget?app=${CHAT_APP.appID}`);
    expect(response.status).toBe(403);
  });
});

describe('what the key widget page lets the browser do', () => {
  it('lets the allowed site frame it and no one else', async () => {
    const response = await requestWidget(CHAT_APP.appID, ALLOWED_SITE);
    expect(response.status).toBe(200);
    const policy = response.headers.get('content-security-policy') ?? '';
    expect(policy).toContain(`frame-ancestors ${ALLOWED_SITE}`);
    expect(policy).not.toContain('frame-ancestors *');
  });

  it('runs only the scripts it marked with this page nonce', async () => {
    const response = await requestWidget(CHAT_APP.appID, ALLOWED_SITE);
    const policy = response.headers.get('content-security-policy') ?? '';
    const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeString();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(await response.text()).toContain(`<script nonce="${nonce}">`);
  });
});
