import { afterAll, beforeAll, describe, expect, it } from 'bun:test';

import { sendAppHalfWithoutPrompt } from '@fiducy/app-share';
import { createProviderFetch } from '@fiducy/app-share';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';

import { API_KEY, createPrompt, startTestService } from './testService.ts';

const PAGE = '<!doctype html><script type="module" src="/page.js"></script>';

const BROWSER_START_MILLISECONDS = 30_000;

let service: Awaited<ReturnType<typeof startTestService>>;
let browser: Browser;
let page: Page;
let pageServer: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  const bundle = await Bun.build({
    entrypoints: [`${import.meta.dir}/browserPage.ts`],
    target: 'browser',
    conditions: ['bun']
  });
  const script = await bundle.outputs[0]?.text();
  pageServer = Bun.serve({
    port: 0,
    fetch: (request) => {
      const isScript = new URL(request.url).pathname === '/page.js';
      const type = isScript ? 'text/javascript' : 'text/html';
      return new Response(isScript ? script : PAGE, { headers: { 'content-type': type } });
    }
  });
  service = await startTestService(3000);
  browser = await chromium.launch();
  page = await browser.newPage();
  const pageOrigin = `http://localhost:${pageServer.port}`;
  service.vault.windowOrigin = pageOrigin;
  await page.goto(pageOrigin);
  await page.waitForFunction(() => 'createRequestID' in window);
}, BROWSER_START_MILLISECONDS);
afterAll(async () => {
  await browser.close();
  await pageServer.stop(true);
  await service.stop();
});

async function connectInPage(pageInput = service.pageInput) {
  const session = await service.startSession();
  return page.evaluate(
    ([input, pageSession, apiKey]) => window.connectInPage(input, pageSession, apiKey),
    [pageInput, session, API_KEY] as const
  );
}

describe('a real browser on another origin', () => {
  it('connects a key, gets a ticket and completes a call', async () => {
    const [recordID = '', handle = '', ticket = ''] = await connectInPage();
    await service.finish(recordID);
    const accepted = await service.acceptHandle(handle);
    if (!accepted.ok) throw new Error(accepted.error);

    const requestID = await page.evaluate(() => window.createRequestID());
    const appInput = service.createAppInput(accepted.value.storedShare, requestID);
    const { target, ...prompt } = createPrompt();
    const [userStatus, app] = await Promise.all([
      page.evaluate(([input, pageTicket, id]) => window.sendHalfInPage(input, pageTicket, id), [
        service.pageInput,
        ticket,
        requestID
      ] as const),
      createProviderFetch(appInput)(`${service.pageInput.gatewayURL}${target}`, prompt)
    ]);
    expect(userStatus).toBe('200');
    expect(await app.text()).toContain('Hello');
    expect(service.receivedMessages.join('')).not.toContain(API_KEY);
  });

  it('can read why a call was refused', async () => {
    const requestID = await page.evaluate(() => window.createRequestID());
    const [userStatus] = await Promise.all([
      page.evaluate(([input, id]) => window.sendHalfInPage(input, 'fiducy_ticket_x', id), [
        service.pageInput,
        requestID
      ] as const),
      sendAppHalfWithoutPrompt(service.createAppInput(await connectStoredShare(), requestID))
    ]);
    expect(userStatus).toBe('ticket-invalid');
  });

  it('sends nothing when the enclave runs other code', async () => {
    const sentBefore = service.receivedMessages.length;
    const pageInput = { ...service.pageInput, enclavePCR0: '22'.repeat(48) };
    await expect(connectInPage(pageInput)).rejects.toThrow('No key was sent');
    expect(service.receivedMessages.length).toBe(sentBefore);
  });
});

async function connectStoredShare() {
  return (await service.connect()).storedShare;
}
