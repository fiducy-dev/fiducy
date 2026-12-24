import { decodeBase64URL, encodeBase64URL, prepareVault, storeUserShare } from '../src';
import { addPasskey, addRecoveryCode, rememberDevice } from '../src';
import { openVault, openWithPasskey, openWithRecoveryCode, readUserShare } from '../src';
import type { OpenedVault, UserShareContext, VaultClient, WindowDependencies } from '../src';

export interface ConnectResult {
  error: string | null;
  context: UserShareContext | null;
  recoveryCode: string | null;
}

declare global {
  interface Window {
    connectKey: (apiKey: string) => Promise<ConnectResult>;
    unlockKey: (context: UserShareContext) => Promise<string>;
    recoverKey: (context: UserShareContext, recoveryCode: string) => Promise<string>;
    changeMethods: (change: 'passkey' | 'code' | 'device', code?: string) => Promise<string>;
    readDevices: () => Promise<Array<{ key: CryptoKey }>>;
  }
}

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  return response.json();
}

const vault: VaultClient = {
  createChallenge: () => post('/challenge', {}),
  unlock: (recordID, proof) => post('/unlock', { recordID, proof }),
  finishRecord: (input) => post('/finish', input),
  addMethod: (manageToken, newMethod) => post('/add-method', { manageToken, newMethod })
};
const dependencies: WindowDependencies = {
  vault,
  relyingPartyID: location.hostname,
  accountName: 'Example app',
  user: { appID: 'app_1', userID: 'user_1' }
};

async function readShare(opened: OpenedVault, context: UserShareContext): Promise<string> {
  const userShare = await readUserShare(opened, context);
  return userShare.ok ? encodeBase64URL(userShare.value) : userShare.error;
}

window.connectKey = async (apiKey) => {
  const prepared = await prepareVault(dependencies);
  if (!prepared.ok) return { error: prepared.error, context: null, recoveryCode: null };
  const { context, userShare } = await post('/start', { apiKey });
  const shareBytes = decodeBase64URL(userShare) ?? new Uint8Array();
  const stored = await storeUserShare(dependencies, prepared.value, context, shareBytes);
  const { recoveryCode } = prepared.value;
  return { error: stored.ok ? null : stored.error, context, recoveryCode };
};

window.unlockKey = async (context) => {
  const opened = await openVault(dependencies, await vault.createChallenge(), context.recordID);
  return opened.ok ? readShare(opened.value, context) : opened.error;
};

window.recoverKey = async (context, recoveryCode) => {
  const opened = await openWithRecoveryCode(dependencies, recoveryCode, context.recordID);
  return opened.ok ? readShare(opened.value, context) : opened.error;
};

window.changeMethods = async (change, code) => {
  const opened = code
    ? await openWithRecoveryCode(dependencies, code, null)
    : await openWithPasskey(dependencies, await vault.createChallenge(), null);
  if (!opened.ok) return opened.error;
  const changeMethod = { passkey: addPasskey, code: addRecoveryCode, device: rememberDevice };
  const changed = await changeMethod[change](dependencies, opened.value);
  return changed.ok ? (changed.value ?? 'done') : changed.error;
};

window.readDevices = () =>
  new Promise((resolve) => {
    const opening = indexedDB.open('fiducy', 1);
    opening.onsuccess = () => {
      if (!opening.result.objectStoreNames.contains('devices')) return resolve([]);
      const reading = opening.result.transaction('devices').objectStore('devices').getAll();
      reading.onsuccess = () => resolve(reading.result);
    };
  });
