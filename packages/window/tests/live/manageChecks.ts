import { SESSION_ID_HEADER, VAULT_ROUTES } from '@fiducy/enclave-channel';
import type { MethodSummary } from '@fiducy/fiducy-share';

import type { createBrowserUser } from './browserUser.ts';
import { check, expectEqual } from './checks.ts';
import type { startLiveApp } from './liveApp.ts';

type LiveApp = Awaited<ReturnType<typeof startLiveApp>>;
type BrowserUser = Awaited<ReturnType<typeof createBrowserUser>>;

export async function checkManaging(gatewayURL: string, app: LiveApp, user: BrowserUser) {
  let recordID = '';
  let sessionID = '';
  let manageToken = '';

  async function manage<Value>(route: string, input = {}): Promise<Value> {
    const response = await fetch(`${gatewayURL}${route}`, {
      method: 'POST',
      headers: { [SESSION_ID_HEADER]: sessionID },
      body: JSON.stringify({ manageToken, ...input })
    });
    const { data } = await response.json();
    if (!data?.ok) throw new Error(data?.error ?? `The gateway answered ${response.status}`);
    return data.value;
  }

  await check('Recovery: a new device gets back in with the recovery code', async () => {
    const connected = await user.connect(false);
    recordID = connected.recordID;
    manageToken = await user.recoverOnNewDevice(connected.recoveryCode);
    const answer = await user.ask(recordID);
    if (!answer.text.includes('Hello')) throw new Error(answer.error ?? answer.text);
  });
  await check('Revocation: a removed passkey is no longer a way to unlock', async () => {
    const session = await app.requestSession(recordID);
    sessionID = (await session.json()).data.sessionID;
    const methods = await manage<MethodSummary[]>(VAULT_ROUTES.listMethods);
    const passkey = methods.find(({ kind }) => kind === 'passkey');
    if (!passkey) throw new Error('No passkey in the list');
    await manage(VAULT_ROUTES.removeMethod, { methodID: passkey.id });
    const remaining = await manage<MethodSummary[]>(VAULT_ROUTES.listMethods);
    expectEqual(remaining.length, methods.length - 1);
    expectEqual(remaining.filter(({ kind }) => kind === 'passkey').length, 0);
  });
  await check('Revocation: a key the user deletes stops at once', async () => {
    await manage(VAULT_ROUTES.deleteRecord);
    expectEqual((await user.ask(recordID)).error, 'no-record');
  });
}
