import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { Browser } from 'playwright';

import type { UserShareContext } from '../src';
import { launchBrowser, openWindow, startTestWindow } from './testWindow.ts';
import type {} from './windowPage.ts';

const PASSKEY_DEVICE = { hasPrf: true, isUserVerified: true };

const BROWSER_START_MILLISECONDS = 30_000;

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
}, BROWSER_START_MILLISECONDS);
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
    const { page, load, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const first = await page.evaluate(() => window.connectKey('sk-first'));
    const second = await page.evaluate(() => window.connectKey('sk-second'));
    expect([first.error, second.error]).toEqual([null, null]);

    for (const [index, { context }] of [first, second].entries()) {
      await load();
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
      devices: (await window.readDevices()).length,
      cookies: document.cookie
    }));
    expect(kept).toEqual({ items: 0, devices: 0, cookies: '' });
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

  it('adds a recovery code that opens the key on a new device, then a passkey there', async () => {
    const vault = await startTestWindow();
    const old = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const { context } = await old.page.evaluate(() => window.connectKey('sk-first'));
    const input = requireContext(context);
    const code = await old.page.evaluate(() => window.changeMethods('code'));
    expect(code).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
    await old.close();

    const { page, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    const recover = (value: string) =>
      page.evaluate(([where, typed]) => window.recoverKey(where, typed), [input, value] as const);
    const typedByHand = code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o');
    expect(await recover(typedByHand)).toBe(vault.userShares[0] ?? '');
    const wrongCode = `${code.startsWith('2') ? '3' : '2'}${code.slice(1)}`;
    expect(await recover(wrongCode)).toBe('unknown_method');

    expect(await page.evaluate((typed) => window.changeMethods('passkey', typed), code)).toBe(
      'done'
    );
    const unlocked = await page.evaluate((value) => window.unlockKey(value), input);
    expect(unlocked).toBe(vault.userShares[0] ?? '');
    const seen = [...vault.writtenItems, ...vault.receivedBodies].join('\n');
    expect(seen).not.toContain(code);
    await close();
    vault.stop();
  });

  it('remembers a device so it unlocks without a touch, with a key nobody can copy', async () => {
    const vault = await startTestWindow();
    const { page, load, setUserVerified, close } = await openWindow(
      browser,
      vault.origin,
      PASSKEY_DEVICE
    );
    const { context } = await page.evaluate(() => window.connectKey('sk-first'));
    expect(await page.evaluate(() => window.changeMethods('device'))).toBe('done');
    await setUserVerified(false);
    await load();
    const input = requireContext(context);
    const unlocked = await page.evaluate((value) => window.unlockKey(value), input);
    expect(unlocked).toBe(vault.userShares[0] ?? '');

    const devices = await page.evaluate(async () =>
      (await window.readDevices()).map(({ key }) => key.extractable)
    );
    expect(devices).toEqual([false]);
    await close();
    vault.stop();
  });

  it('never falls back to a device key when the user cancels', async () => {
    const vault = await startTestWindow();
    const { page, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    await page.evaluate(() => {
      navigator.credentials.create = () =>
        Promise.reject(new DOMException('The user cancelled', 'NotAllowedError'));
    });
    const connected = await page.evaluate(() => window.connectKey('sk-first'));
    expect(connected.error).toBe('user_cancelled');
    expect(await page.evaluate(async () => (await window.readDevices()).length)).toBe(0);
    expect(vault.receivedBodies).toEqual([]);
    await close();
    vault.stop();
  });

  it('never falls back to a device key when the user cancels a second prompt', async () => {
    const vault = await startTestWindow();
    const { page, close } = await openWindow(browser, vault.origin, PASSKEY_DEVICE);
    await page.evaluate(() => {
      PublicKeyCredential.prototype.getClientExtensionResults = () => ({ prf: { enabled: true } });
      navigator.credentials.get = () =>
        Promise.reject(new DOMException('The user cancelled', 'NotAllowedError'));
    });
    const connected = await page.evaluate(() => window.connectKey('sk-first'));
    expect(connected).toEqual({ error: 'user_cancelled', context: null, recoveryCode: null });
    expect(await page.evaluate(async () => (await window.readDevices()).length)).toBe(0);
    expect(vault.receivedBodies).toEqual([]);
    await close();
    vault.stop();
  });

  it('works without PRF through a device key and a recovery code', async () => {
    const vault = await startTestWindow();
    const device = { hasPrf: false, isUserVerified: true };
    const { page, load, close } = await openWindow(browser, vault.origin, device);
    const connected = await page.evaluate(() => window.connectKey('sk-first'));
    expect(connected.error).toBeNull();
    const input = requireContext(connected.context);
    await load();
    const unlocked = await page.evaluate((value) => window.unlockKey(value), input);
    expect(unlocked).toBe(vault.userShares[0] ?? '');
    await close();

    const other = await openWindow(browser, vault.origin, device);
    const recovered = await other.page.evaluate(([where, code]) => window.recoverKey(where, code), [
      input,
      connected.recoveryCode ?? ''
    ] as const);
    expect(recovered).toBe(vault.userShares[0] ?? '');
    await other.close();
    vault.stop();
  });
});
