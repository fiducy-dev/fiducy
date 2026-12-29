import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { connectKey, openSession, requestTicket } from '@fiducy/enclave-channel';
import { readUserShare, storeUserShare } from '@fiducy/user-share';
import type { OpenedVault, PreparedVault } from '@fiducy/user-share';

import type { FiducyWindow, OpenWindowInput, WindowMessage, WindowResult } from './types.ts';
import { createVaultClient } from './vaultClient.ts';

export async function openWindowSession({
  gatewayURL,
  enclaveKeys,
  sessionID,
  relyingPartyID
}: OpenWindowInput): Promise<Result<FiducyWindow, string>> {
  const enclaveKey = await enclaveKeys.read();
  if (!enclaveKey.ok) return enclaveKey;
  const opened = await openSession({ gatewayURL, enclaveKeys }, sessionID);
  if (!opened.ok) return opened;
  const session = opened.value;
  const { appID, userID, appName } = session;
  const dependencies = {
    vault: createVaultClient(gatewayURL, sessionID),
    relyingPartyID,
    accountName: appName,
    user: { appID, userID }
  };
  return succeed({ connection: { gatewayURL, enclaveKeys }, session, dependencies });
}

export async function finishConnecting(
  fiducyWindow: FiducyWindow,
  prepared: PreparedVault,
  provider: string,
  apiKey: string
): Promise<Result<WindowResult, string>> {
  const { connection, session, dependencies } = fiducyWindow;
  const connected = await connectKey(connection, session, provider, apiKey);
  if (!connected.ok) return connected;
  const { recordID, handle, userShare, finishToken } = connected.value;
  const context = { ...dependencies.user, recordID };
  const vault = createVaultClient(connection.gatewayURL, session.sessionID, finishToken);
  const stored = await storeUserShare({ ...dependencies, vault }, prepared, context, userShare);
  if (!stored.ok) {
    userShare.fill(0);
    return stored;
  }
  return getTicket(fiducyWindow, recordID, userShare, handle);
}

export async function finishUnlocking(
  fiducyWindow: FiducyWindow,
  opened: OpenedVault
): Promise<Result<WindowResult, string>> {
  const { recordID } = fiducyWindow.session;
  if (!recordID) return fail('no_record');
  try {
    const context = { ...fiducyWindow.dependencies.user, recordID };
    const userShare = await readUserShare(opened, context);
    return userShare.ok
      ? await getTicket(fiducyWindow, recordID, userShare.value, null)
      : userShare;
  } finally {
    opened.wrappingKey.fill(0);
  }
}

export function handToPage({ session }: FiducyWindow, result: WindowResult): boolean {
  const opener = window.opener as Window | null;
  if (!opener) return false;
  const message: WindowMessage = { type: 'fiducy:done', sessionID: session.sessionID, ...result };
  opener.postMessage(message, session.pageOrigin);
  return true;
}

async function getTicket(
  { connection, session }: FiducyWindow,
  recordID: string,
  userShare: Bytes,
  handle: string | null
): Promise<Result<WindowResult, string>> {
  const issued = await requestTicket(connection, session, recordID, userShare);
  return issued.ok ? succeed({ ...issued.value, recordID, handle }) : issued;
}
