import { decodeBase64URL, encodeBase64URL, openWrappingKey } from '../src';
import { storeUserShare, unlockUserShare } from '../src';
import type { UserShareContext, VaultClient } from '../src';

declare global {
  interface Window {
    connectKey: (apiKey: string) => Promise<ConnectResult>;
    unlockKey: (context: UserShareContext) => Promise<string>;
  }
}

export interface ConnectResult {
  error: string | null;
  context: UserShareContext | null;
}

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  return response.json();
}

const vault: VaultClient = {
  createChallenge: () => post('/challenge', {}),
  unlock: (recordID, assertion) => post('/unlock', { recordID, assertion }),
  finishRecord: (input) => post('/finish', input)
};
const dependencies = { vault, relyingPartyID: location.hostname };

window.connectKey = async (apiKey) => {
  const opened = await openWrappingKey(dependencies, 'Example app');
  if (!opened.ok) return { error: opened.error, context: null };
  const { context, userShare } = await post('/start', { apiKey });
  const shareBytes = decodeBase64URL(userShare) ?? new Uint8Array();
  const stored = await storeUserShare(dependencies, opened.value, context, shareBytes);
  return { error: stored.ok ? null : stored.error, context };
};

window.unlockKey = async (context) => {
  const unlocked = await unlockUserShare(dependencies, context);
  return unlocked.ok ? encodeBase64URL(unlocked.value) : unlocked.error;
};
