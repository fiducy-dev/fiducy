import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { chromium } from 'playwright';

import { RATE_LIMITED_API_KEY_MARK, REVOKED_API_KEY_MARK, SAMPLE_API_KEY } from '@fiducy/testing';
import { startGatewayHarness } from './harness';
import { startHostPage } from './hostPage';

import type { Browser } from 'playwright';
import type { AppRegistration } from '../src/types';

let harness: Awaited<ReturnType<typeof startGatewayHarness>>;
let hostPage: Awaited<ReturnType<typeof startHostPage>>;
let providerHostPage: Awaited<ReturnType<typeof startHostPage>>;
let browser: Browser;

const MINIMUM_TOUCH_TARGET_PIXELS = 44;
const WAIT_UNTIL_FRAME_FITS_CONTENT = `new Promise((resolve) => {
  const check = () => {
    const contentHeight = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (contentHeight === window.innerHeight) return resolve(contentHeight);
    requestAnimationFrame(check);
  };
  check();
})`;

const widgetApp: AppRegistration = {
  appID: 'app_widgetdemo',
  name: 'Chatforge',
  appSecret: 'app_sk_widgetdemo_7Hc3Bk8Pz1Ys5Ue',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: []
};

beforeAll(async () => {
  harness = await startGatewayHarness([widgetApp]);
  hostPage = await startHostPage(harness.gatewayURL, widgetApp.appID);
  providerHostPage = await startHostPage(harness.gatewayURL, widgetApp.appID, 'openai');
  widgetApp.allowedOrigins.push(hostPage.hostURL, providerHostPage.hostURL);
  browser = await chromium.launch();
}, 30000);

afterAll(async () => {
  await browser.close();
  hostPage.server.stop(true);
  providerHostPage.server.stop(true);
  harness.stop();
});

async function callProviderWith(handle: string) {
  const response = await fetch(`${harness.gatewayURL}/openai/v1/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${widgetApp.appSecret}`,
      'x-key-handle': handle,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages: [] })
  });
  const forwarded = harness.mockProvider.recordedRequests.at(-1);
  return { status: response.status, upstreamKey: forwarded?.headers.get('authorization') };
}

describe('the embedded key widget', () => {
  it('hands the host page a working handle and never the key', async () => {
    const page = await browser.newPage();
    await page.goto(hostPage.hostURL);
    const widget = page.frameLocator('iframe');
    await widget.getByLabel('Your API key').fill(SAMPLE_API_KEY);
    await widget.getByRole('button', { name: 'Save key' }).click();
    await page.locator('#result', { hasText: /^kh_/ }).waitFor();

    const handle = (await page.textContent('#result')) ?? '';
    expect(await page.content()).not.toContain(SAMPLE_API_KEY);
    expect(await widget.getByText('Key saved and encrypted.').isVisible()).toBe(true);
    expect(await callProviderWith(handle)).toEqual({
      status: 200,
      upstreamKey: `Bearer ${SAMPLE_API_KEY}`
    });
    await page.close();
  });

  it('keeps the key input out of reach of the host page script', async () => {
    const page = await browser.newPage();
    await page.goto(hostPage.hostURL);
    await page.frameLocator('iframe').getByLabel('Your API key').waitFor();
    const canReadFrame = await page.evaluate(
      "(() => { try { return document.querySelector('iframe').contentDocument !== null; } catch { return false; } })()"
    );
    expect(canReadFrame).toBe(false);
    await page.close();
  });

  it('shows the gateway error inside the widget and reports it to the host', async () => {
    const page = await browser.newPage();
    await page.goto(hostPage.hostURL);
    const widget = page.frameLocator('iframe');
    await widget.getByLabel('Your API key').fill('x'.repeat(600));
    await widget.getByRole('button', { name: 'Save key' }).click();
    await page.locator('#result', { hasText: /^error/ }).waitFor();
    expect(await widget.getByRole('status').first().textContent()).toContain('apiKey is required');
    await page.close();
  });

  it('keeps the key away from autofill and password managers', async () => {
    const page = await browser.newPage();
    await page.goto(hostPage.hostURL);
    const input = page.frameLocator('iframe').getByLabel('Your API key');
    await input.waitFor();
    expect(await input.getAttribute('autocomplete')).toBe('off');
    expect(await input.getAttribute('data-1p-ignore')).toBe('');
    expect(await input.getAttribute('data-lpignore')).toBe('true');
    expect(await input.getAttribute('data-bwignore')).toBe('');
    expect(await input.getAttribute('data-form-type')).toBe('other');
    await page.close();
  });

  it('tells the host page how tall it is so nothing is cut off', async () => {
    const page = await browser.newPage();
    await page.goto(hostPage.hostURL);
    await page.frameLocator('iframe').getByLabel('Your API key').waitFor();
    const widgetFrame = page.frame({ url: /\/widget/ });
    if (!widgetFrame) throw new Error('the widget frame never loaded');
    await widgetFrame.evaluate('document.fonts.ready.then(() => true)');
    const contentHeight = await widgetFrame.evaluate<number>(WAIT_UNTIL_FRAME_FITS_CONTENT);
    const frameHeight = (await page.locator('iframe').boundingBox())?.height;
    expect(frameHeight).toBe(contentHeight);
    await page.close();
  });
});

describe('the key widget on a phone', () => {
  it('gives every control a 44px touch target', async () => {
    const context = await browser.newContext({
      hasTouch: true,
      viewport: { width: 390, height: 844 }
    });
    const page = await context.newPage();
    await page.goto(hostPage.hostURL);
    const widget = page.frameLocator('iframe');
    await widget.getByLabel('Your API key').waitFor();
    const controls = [
      widget.getByLabel('Your API key'),
      widget.getByRole('button', { name: 'Show' }),
      widget.getByRole('button', { name: 'Save key' })
    ];
    for (const control of controls) {
      expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(
        MINIMUM_TOUCH_TARGET_PIXELS
      );
    }
    await context.close();
  });
});

describe('widget access rules', () => {
  it('refuses to render for a site the app did not allow', async () => {
    const widgetURL = `${harness.gatewayURL}/widget?app=${widgetApp.appID}&origin=https://evil.example`;
    expect((await fetch(widgetURL)).status).toBe(403);
  });

  it('only lets the allowed site frame it and blocks inline injection', async () => {
    const widgetURL = `${harness.gatewayURL}/widget?app=${widgetApp.appID}&origin=${hostPage.hostURL}`;
    const policy = (await fetch(widgetURL)).headers.get('content-security-policy') ?? '';
    expect(policy).toContain(`frame-ancestors ${hostPage.hostURL}`);
    expect(policy).toContain("script-src 'nonce-");
  });

  it('rejects key submissions sent from other websites', async () => {
    const response = await fetch(`${harness.gatewayURL}/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ appID: widgetApp.appID, apiKey: SAMPLE_API_KEY })
    });
    expect(response.status).toBe(403);
  });

  it('names the provider and catches a key pasted from another provider', async () => {
    const page = await browser.newPage();
    await page.goto(providerHostPage.hostURL);
    const widget = page.frameLocator('iframe');
    const input = widget.getByLabel('Your OpenAI API key');
    expect(await input.getAttribute('placeholder')).toBe('Paste your OpenAI key');
    await input.fill('sk-ant-api03-7Hc3Bk8Pz1Ys5UeQw2Lr9Tn4Wd6Mx0Va-Fg');
    await widget.getByRole('button', { name: 'Save key' }).click();
    await page.locator('#result', { hasText: /^error/ }).waitFor();
    expect(await widget.getByRole('status').first().textContent()).toBe(
      'This looks like an Anthropic key. Paste your OpenAI key.'
    );
    expect(await widget.getByText('Key saved and encrypted.').isVisible()).toBe(false);
    await page.close();
  });

  it('shows the provider refusal in the box and hands the host page no handle', async () => {
    const page = await browser.newPage();
    await page.goto(providerHostPage.hostURL);
    const widget = page.frameLocator('iframe');
    await widget.getByLabel('Your OpenAI API key').fill(`${SAMPLE_API_KEY}${REVOKED_API_KEY_MARK}`);
    await widget.getByRole('button', { name: 'Save key' }).click();
    await page.locator('#result', { hasText: /^error/ }).waitFor();
    expect(await widget.getByRole('status').first().textContent()).toBe(
      'OpenAI says this key is not valid. Copy the whole key again, or make a new one.'
    );
    expect(await page.textContent('#result')).not.toContain('kh_');
    await page.close();
  });

  it('saves the key and says so when the provider could not check it', async () => {
    const page = await browser.newPage();
    await page.goto(providerHostPage.hostURL);
    const widget = page.frameLocator('iframe');
    const limitedKey = `${SAMPLE_API_KEY}${RATE_LIMITED_API_KEY_MARK}`;
    await widget.getByLabel('Your OpenAI API key').fill(limitedKey);
    await widget.getByRole('button', { name: 'Save key' }).click();
    await page.locator('#result', { hasText: /^kh_/ }).waitFor();
    const note = widget.getByText('OpenAI could not be reached to check the key.', {
      exact: false
    });
    expect(await note.isVisible()).toBe(true);
    await page.close();
  });
});
