import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Browser } from 'playwright';

import type { UserShareContext } from '../src';
import { launchBrowser, openWindow, startTestWindow } from './testWindow.ts';
import type {} from './windowPage.ts';

const PASSKEY_DEVICE = { hasPrf: true, isUserVerified: true };

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser.close();
});

function requireContext(context: UserShareContext | null): UserShareContext {
  if (!context) throw new Error('The key was not connected');
  return context;
}

describe('the user share in a real browser', () => {
  it('connects two keys with one passkey and unlocks both after a reload', async () => {
    const vault = await startTestWindow();
    const { page, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const first = await page.evaluate(() => window.connectKey('sk-first'));
    const second = await page.evaluate(() => window.connectKey('sk-second'));
    expect([first.error, second.error]).toEqual([null, null]);

    for (const [index, { context }] of [first, second].entries()) {
      await page.reload();
      await page.waitForFunction(() => 'unlockKey' in window);
      const unlocked = await page.evaluate(
        (input) => window.unlockKey(input),
        requireContext(context)
      );
      expect(unlocked).toBe(vault.userShares[index] ?? '');
    }
    await close();
    vault.stop();
  });

  it('keeps the user share out of storage, requests and the browser', async () => {
    const vault = await startTestWindow();
    const { page, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const { context } = await page.evaluate(() => window.connectKey('sk-first'));
    await page.evaluate((input) => window.unlockKey(input), requireContext(context));

    const seen = [...vault.writtenItems, ...vault.receivedBodies].join('\n');
    expect(vault.userShares).toHaveLength(1);
    for (const userShare of vault.userShares) expect(seen).not.toContain(userShare);
    expect(seen).not.toContain('"prf"');
    const kept = await page.evaluate(async () => ({
      items: localStorage.length + sessionStorage.length,
      databases: (await indexedDB.databases()).length,
      cookies: document.cookie
    }));
    expect(kept).toEqual({ items: 0, databases: 0, cookies: '' });
    await close();
    vault.stop();
  });

  it("does not unlock without the user's face, finger or PIN", async () => {
    const vault = await startTestWindow();
    const { page, setUserVerified, close } = await openWindow(
      browser,
      vault.origin,
      PASSKEY_DEVICE
    );
    const { context } = await page.evaluate(() => window.connectKey('sk-first'));
    const input = requireContext(context);
    await setUserVerified(false);
    expect(await page.evaluate((value) => window.unlockKey(value), input)).toBe('user_cancelled');
    await close();
    vault.stop();
  });

  it('refuses a device that does not have the passkey', async () => {
    const vault = await startTestWindow();
    const owner = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const { context } = await owner.page.evaluate(() => window.connectKey('sk-first'));
    const stranger = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const input = requireContext(context);
    const unlocked = await stranger.page.evaluate((value) => window.unlockKey(value), input);
    expect(unlocked).toBe('user_cancelled');
    await owner.close();
    await stranger.close();
    vault.stop();
  });

  it('says so when the device has no PRF, before any key is sent', async () => {
    const vault = await startTestWindow();
    const device = { hasPrf: false, isUserVerified: true };
    const { page, close } = await openWindow(browser, vault.origin, device);
    const connected = await page.evaluate(() => window.connectKey('sk-first'));
    expect(connected.error).toBe('prf_unsupported');
    expect(vault.receivedBodies).toEqual([]);
    await close();
    vault.stop();
  });
});
