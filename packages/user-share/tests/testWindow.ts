import type { ItemStore, VaultDependencies } from '@fiducy/fiducy-share';
import { createLocalShareWrapper, createMemoryItemStore } from '@fiducy/fiducy-share';
import { addUnlockMethod, createUnlockChallenge, finishRecord } from '@fiducy/fiducy-share';
import { startRecord, unlock } from '@fiducy/fiducy-share';
import { chromium } from 'playwright';
import type { Browser } from 'playwright';

import { encodeBase64URL } from '../src';

const PAGE = '<!doctype html><script type="module" src="/page.js"></script>';

export interface PasskeyDevice {
  hasPrf: boolean;
  isUserVerified: boolean;
}

function watchStore(store: ItemStore, written: string[]): ItemStore {
  return {
    ...store,
    create: (key, value, expiresAt) => {
      written.push(value);
      return store.create(key, value, expiresAt);
    },
    replace: (key, oldValue, newValue) => {
      written.push(newValue);
      return store.replace(key, oldValue, newValue);
    }
  };
}

export async function startTestWindow() {
  const bundle = await Bun.build({
    entrypoints: [`${import.meta.dir}/windowPage.ts`],
    target: 'browser',
    conditions: ['bun']
  });
  const script = await bundle.outputs[0]?.text();
  if (!script) throw new Error('The window page did not build');

  const user = { appID: 'app_1', userID: 'user_1' };
  const writtenItems: string[] = [];
  const receivedBodies: string[] = [];
  const userShares: string[] = [];

  async function answer(path: string, body: string): Promise<unknown> {
    if (path === '/challenge') return createUnlockChallenge(vault, user);
    receivedBodies.push(body);
    const input = JSON.parse(body);
    if (path === '/finish') return finishRecord(vault, input);
    if (path === '/unlock') return unlock(vault, user, input.recordID, input.proof);
    if (path === '/add-method') {
      return addUnlockMethod(vault, user, input.manageToken, input.newMethod);
    }

    const started = await startRecord(vault, user, 'openai', input.apiKey);
    const userShare = encodeBase64URL(started.userShare);
    userShares.push(userShare);
    return { context: { ...user, recordID: started.recordID }, userShare };
  }

  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (request.method === 'POST') {
        return Response.json(await answer(pathname, await request.text()));
      }
      const isScript = pathname === '/page.js';
      const type = isScript ? 'text/javascript' : 'text/html';
      return new Response(isScript ? script : PAGE, { headers: { 'content-type': type } });
    }
  });

  const vault: VaultDependencies = {
    records: watchStore(createMemoryItemStore(), writtenItems),
    userItems: watchStore(createMemoryItemStore(), writtenItems),
    shareWrapper: createLocalShareWrapper(crypto.getRandomValues(new Uint8Array(32))),
    windowOrigin: `http://localhost:${server.port}`
  };
  return {
    origin: vault.windowOrigin,
    user,
    writtenItems,
    receivedBodies,
    userShares,
    stop: () => server.stop(true)
  };
}

export async function openWindow(browser: Browser, origin: string, device: PasskeyDevice) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send('WebAuthn.enable');
  const { authenticatorId } = await session.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      automaticPresenceSimulation: true,
      ...device
    }
  });
  const load = async () => {
    await page.goto(origin);
    await page.waitForFunction(() => 'changeMethods' in window);
  };
  await load();
  const setUserVerified = (isUserVerified: boolean) =>
    session.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified });
  return { page, load, setUserVerified, close: () => context.close() };
}

export function launchBrowser(): Promise<Browser> {
  return chromium.launch();
}
