import { VAULT_ROUTES } from '@fiducy/enclave-channel';
import type { Browser, Page } from 'playwright';

import { API_KEY, PAGE_ORIGIN } from './settings.ts';

const WAIT_MILLISECONDS = 60_000;

export async function createBrowserUser(browser: Browser) {
  const context = await browser.newContext();
  context.setDefaultTimeout(WAIT_MILLISECONDS);
  const requests: string[] = [];
  context.on('request', (request) => requests.push(request.postData() ?? ''));
  const page = await context.newPage();
  await page.goto(PAGE_ORIGIN);

  async function openPopup(button: '#connect' | '#unlock', hasPrf: boolean): Promise<Page> {
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.click(button)]);
    const session = await context.newCDPSession(popup);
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
    return popup;
  }

  async function readResult(count: number) {
    await page.waitForFunction((expected) => window.liveResults.length >= expected, count);
    const result = await page.evaluate(() => window.liveResults.at(-1));
    if (!result?.ok) throw new Error(result?.error ?? 'No result');
    return result.value;
  }

  async function connect(hasPrf: boolean) {
    const popup = await openPopup('#connect', hasPrf);
    await popup.click('#prepare');
    await popup.fill('#api-key', API_KEY);
    await popup.click('#key-form button');
    if (hasPrf) return { ...(await readResult(1)), recoveryCode: '' };
    await popup.waitForSelector('#code:not([hidden])');
    const recoveryCode = (await popup.textContent('#new-code')) ?? '';
    await popup.click('#code-saved');
    return { ...(await readResult(1)), recoveryCode };
  }

  async function recoverOnNewDevice(recoveryCode: string) {
    const popup = await openPopup('#unlock', true);
    await popup.waitForSelector('#unlock:not([hidden])');
    await popup.evaluate(() => indexedDB.deleteDatabase('fiducy'));
    await popup.click('#lost');
    await popup.fill('#recovery-code', recoveryCode);
    const [unlocked] = await Promise.all([
      popup.waitForResponse((response) => response.url().endsWith(VAULT_ROUTES.unlock)),
      popup.click('#recovery-form button')
    ]);
    const { manageToken } = (await unlocked.json()).data.value;
    await popup.click('#add-passkey');
    await readResult(2);
    return manageToken as string;
  }

  return {
    connect,
    recoverOnNewDevice,
    requests,
    ask: (recordID: string) => page.evaluate((id) => window.askLive(id), recordID),
    close: () => context.close()
  };
}
