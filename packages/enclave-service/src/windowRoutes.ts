import { fail, succeed } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';
import { SESSIONS_ROUTE, decodeJSON, isObject, isText } from '@fiducy/enclave-channel';
import { VAULT_ROUTES } from '@fiducy/enclave-channel';
import { addUnlockMethod, createUnlockChallenge, deleteRecord } from '@fiducy/fiducy-share';
import { finishRecord, listUnlockMethods, mayManage } from '@fiducy/fiducy-share';
import { removeUnlockMethod, unlock } from '@fiducy/fiducy-share';
import type { VaultUser } from '@fiducy/fiducy-share';

import { refuse } from './failures.ts';
import { readAppSecret } from './halves.ts';
import { isShortText, parseUnlockMethod, parseUnlockMethods } from './parseUnlockInput.ts';
import { parseUnlockProof } from './parseUnlockInput.ts';
import { createSession, hashToken, readSession } from './sessions.ts';
import type { EnclaveDependencies, StoredSession } from './types.ts';

export async function answerWindowRoute(
  dependencies: EnclaveDependencies,
  request: Request,
  pathname: string,
  sessionID: string,
  message: Bytes
): Promise<Response | null> {
  const input = decodeJSON(message);
  if (!isObject(input)) return refuse('malformed');
  if (pathname === SESSIONS_ROUTE) return startSession(dependencies, request, input);
  const session = await readSession(dependencies.vault.records, sessionID);
  if (!session) return refuse('session-not-found');
  return answerVaultRoute(dependencies, pathname, session, input);
}

async function startSession(
  { authenticateApp, readApp, appKeys, vault }: EnclaveDependencies,
  request: Request,
  { userID, recordID = null, pageOrigin }: Record<string, unknown>
): Promise<Response> {
  const appID = await authenticateApp(readAppSecret(request.headers));
  const app = appID ? await readApp(appID) : null;
  if (!appID || !app) return refuse('app-not-recognized');
  if (!isShortText(userID) || !isShortText(pageOrigin)) return refuse('malformed');
  if (recordID !== null && !isShortText(recordID)) return refuse('malformed');
  if (!app.allowedOrigins.includes(pageOrigin)) return refuse('origin-not-allowed');
  const appKey = await appKeys.readApproved(appID);
  if (!appKey.ok) return refuse(appKey.error);
  if (!appKey.value) return refuse('app-key-not-approved');
  const sessionID = await createSession(vault.records, { appID, userID, recordID, pageOrigin });
  return Response.json({ data: { sessionID }, message: 'Open the window with this session' });
}

async function answerVaultRoute(
  { vault }: EnclaveDependencies,
  pathname: string,
  { appID, userID, recordID: sessionRecordID, finishTokenHash }: StoredSession,
  input: Record<string, unknown>
): Promise<Response | null> {
  const user = { appID, userID };
  if (pathname === VAULT_ROUTES.challenge) return reply(await createUnlockChallenge(vault, user));

  if (pathname === VAULT_ROUTES.unlock) {
    const proof = parseUnlockProof(input.proof);
    const isAllowed = input.recordID === null || input.recordID === sessionRecordID;
    if (!proof || !isAllowed) return refuse('malformed');
    return reply(
      await unlock(vault, user, input.recordID === null ? null : sessionRecordID, proof)
    );
  }
  if (pathname === VAULT_ROUTES.finish) {
    const firstMethods = parseUnlockMethods(input.firstMethods);
    const { wrappedUserShare, finishToken } = input;
    if (!sessionRecordID || !firstMethods || !isShortText(wrappedUserShare)) {
      return refuse('malformed');
    }
    if (!isText(finishToken) || (await hashToken(finishToken)) !== finishTokenHash) {
      return refuse('session-not-found');
    }
    const context = { ...user, recordID: sessionRecordID };
    return reply(await finishRecord(vault, { context, wrappedUserShare, firstMethods }));
  }
  return manageVault(vault, pathname, { user, recordID: sessionRecordID }, input);
}

async function manageVault(
  vault: EnclaveDependencies['vault'],
  pathname: string,
  { user, recordID }: { user: VaultUser; recordID: string | null },
  { manageToken, newMethod, methodID }: Record<string, unknown>
): Promise<Response> {
  if (!isShortText(manageToken)) return refuse('malformed');
  if (pathname === VAULT_ROUTES.methods) {
    const parsedMethod = parseUnlockMethod(newMethod);
    if (!parsedMethod) return refuse('malformed');
    return reply(await addUnlockMethod(vault, user, manageToken, parsedMethod));
  }
  if (pathname === VAULT_ROUTES.removeMethod) {
    if (!isShortText(methodID)) return refuse('malformed');
    return reply(await removeUnlockMethod(vault, user, manageToken, methodID));
  }
  if (!(await mayManage(vault, user, manageToken))) return reply(fail('unknown_manage_token'));
  if (pathname === VAULT_ROUTES.listMethods) {
    return reply(succeed(await listUnlockMethods(vault, user)));
  }
  if (!recordID) return refuse('malformed');
  const isDeleted = await deleteRecord(vault, { ...user, recordID });
  return reply(isDeleted ? succeed(null) : fail('no_record'));
}

function reply(data: unknown): Response {
  return Response.json({ data, message: 'Done' });
}
