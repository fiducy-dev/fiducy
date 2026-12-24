import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';

import { chromium } from 'playwright';
import type { Browser, BrowserContext, Page } from 'playwright';

import { API_KEY } from '../../enclave-service/tests/testService.ts';
import { startTestApp } from './testApp.ts';

const START_MILLISECONDS = 30_000;
const TEST_MILLISECONDS = 20_000;

let app: Awaited<ReturnType<typeof startTestApp>>;
let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
}, START_MILLISECONDS);
beforeEach(async () => {
  app = await startTestApp();
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(app.appURL);
});
afterEach(async () => {
  await context.close();
  await app.stop();
});
afterAll(() => browser.close());

async function addAuthenticator(target: Page, hasPrf: boolean) {
  const session = await context.newCDPSession(target);
  await session.send('WebAuthn.enable');
  const options = {
    protocol: 'ctap2',
    ctap2Version: 'ctap2_1',
    transport: 'internal',
    hasResidentKey: true,
    hasUserVerification: true,
    isUserVerified: true,
    automaticPresenceSimulation: true,
    hasPrf
  } as const;
  await session.send('WebAuthn.addVirtualAuthenticator', { options });
}

async function openPopup(button: '#connect' | '#unlock', hasPrf = true): Promise<Page> {
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.click(button)]);
  await addAuthenticator(popup, hasPrf);
  return popup;
}

async function connect(hasPrf = true): Promise<string | null> {
  const popup = await openPopup('#connect', hasPrf);
  await enterKey(popup);
  if (hasPrf) return waitForResult(1).then(() => null);
  await popup.waitForSelector('#code:not([hidden])');
  const recoveryCode = await popup.textContent('#new-code');
  await popup.click('#code-saved');
  await waitForResult(1);
  return recoveryCode;
}

async function enterKey(popup: Page) {
  await popup.click('#prepare');
  await popup.fill('#api-key', API_KEY);
  await popup.click('#key-form button');
}

function recordMessages() {
  return page.evaluateHandle(() => {
    const messages: unknown[] = [];
    window.addEventListener('message', ({ data }) => messages.push(data));
    return messages;
  });
}

async function waitForResult(count: number) {
  await page.waitForFunction((expected) => window.results.length === expected, count);
  return page.evaluate(() => window.results.at(-1));
}

async function ask() {
  return page.evaluate(() => {
    const [first] = window.results;
    return window.ask(first?.ok ? first.value.recordID : '');
  });
}

describe('the Fiducy window', () => {
  it(
    'connects a key with a passkey and lets the app use it',
    async () => {
      await connect();
      const answer = await ask();
      expect(answer.page).toBe('200');
      expect(answer.server).toContain('Hello');
      expect(page.context().pages().length).toBe(1);
    },
    TEST_MILLISECONDS
  );

  it(
    'keeps the ticket and the API key away from the app server',
    async () => {
      await connect();
      const result = await waitForResult(1);
      await ask();
      const traffic = app.received.join('');
      expect(result?.ok && traffic.includes(result.value.ticket)).toBe(false);
      expect(traffic).not.toContain(API_KEY);
      expect(app.service.receivedMessages.join('')).not.toContain(API_KEY);
    },
    TEST_MILLISECONDS
  );

  it(
    'stops before anything can be typed when the enclave runs other code',
    async () => {
      app.configuration.enclavePCR0 = '22'.repeat(48);
      const popup = await openPopup('#connect');
      await popup.waitForSelector('section:not([hidden]):not(#loading)');
      expect(await popup.locator('#stopped').isVisible()).toBe(true);
      expect(await popup.locator('button:visible, input:visible').count()).toBe(0);
    },
    TEST_MILLISECONDS
  );

  it(
    'sends the app page the named ticket fields and nothing else',
    async () => {
      const messages = await recordMessages();
      await connect();
      const sent = await messages.jsonValue();
      expect(sent).toEqual([
        {
          type: 'fiducy:done',
          sessionID: expect.any(String),
          recordID: expect.any(String),
          handle: expect.stringMatching(/^fiducy_handle_/),
          ticket: expect.stringMatching(/^fiducy_ticket_/),
          ticketID: expect.any(String),
          expiresAt: expect.any(Number)
        }
      ]);
    },
    TEST_MILLISECONDS
  );

  it(
    'sends nothing to a page on another origin than the session names',
    async () => {
      const messages = await recordMessages();
      const { sessionID } = await app.service.startSession();
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        page.evaluate((url) => {
          window.open(url);
        }, `${app.windowURL}/#session=${sessionID}`)
      ]);
      await addAuthenticator(popup, true);
      await enterKey(popup);
      await popup.waitForSelector('#done:not([hidden])');
      await popup.evaluate(() => window.opener.postMessage('last message', '*'));
      await page.waitForFunction((received) => received.includes('last message'), messages);
      expect(await messages.jsonValue()).toEqual(['last message']);
    },
    TEST_MILLISECONDS
  );

  it(
    'unlocks without a prompt on a device that has no passkey',
    async () => {
      await connect(false);
      const popup = await openPopup('#unlock', false);
      await popup.click('#use-passkey');
      expect(await waitForResult(2)).toMatchObject({ ok: true, value: { handle: null } });
      expect((await ask()).server).toContain('Hello');
    },
    TEST_MILLISECONDS
  );

  it(
    'gets back in on a new device with the recovery code and adds a passkey',
    async () => {
      const recoveryCode = await connect(false);
      const popup = await openPopup('#unlock');
      await popup.waitForSelector('#unlock:not([hidden])');
      await popup.evaluate(() => indexedDB.deleteDatabase('fiducy'));
      await popup.click('#lost');
      await popup.fill('#recovery-code', 'WRONG-CODE');
      await popup.click('#recovery-form button');
      await popup.waitForSelector('#problem:not([hidden])');
      await popup.fill('#recovery-code', recoveryCode ?? '');
      await popup.click('#recovery-form button');
      await popup.click('#add-passkey');
      expect(await waitForResult(2)).toMatchObject({ ok: true });
      expect((await ask()).server).toContain('Hello');
    },
    TEST_MILLISECONDS
  );

  it(
    'tells the page when the user closes the window',
    async () => {
      const popup = await openPopup('#connect');
      await popup.waitForSelector('#connect:not([hidden])');
      await popup.close();
      expect(await waitForResult(1)).toEqual({ ok: false, error: 'window_closed' });
    },
    TEST_MILLISECONDS
  );

  it(
    'removes the session from the address and stops without a valid one',
    async () => {
      const popup = await openPopup('#connect');
      await popup.waitForSelector('#connect:not([hidden])');
      expect(popup.url()).toBe(`${app.windowURL}/`);
      await popup.goto(`${app.windowURL}/#session=wrong`);
      await popup.reload();
      await popup.waitForSelector('#stopped:not([hidden])');
    },
    TEST_MILLISECONDS
  );
});
