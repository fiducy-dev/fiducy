import type { Bytes } from '@fiducy/core';
import { SESSIONS_ROUTE, SESSION_ROUTE, decodeJSON, isObject } from '@fiducy/enclave-channel';
import { VAULT_ROUTES } from '@fiducy/enclave-channel';
import type { WindowSession } from '@fiducy/enclave-channel';
import { addUnlockMethod, createUnlockChallenge, finishRecord } from '@fiducy/fiducy-share';
import { unlock } from '@fiducy/fiducy-share';

import { refuse } from './failures.ts';
import { readAppSecret } from './halves.ts';
import { isShortText, parseUnlockMethod, parseUnlockMethods } from './parseUnlockInput.ts';
import { parseUnlockProof } from './parseUnlockInput.ts';
import { createSession, readSession } from './sessions.ts';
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
  if (pathname === SESSION_ROUTE) return describeSession(dependencies, sessionID, session);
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

async function describeSession(
  { readApp }: EnclaveDependencies,
  sessionID: string,
  session: StoredSession
): Promise<Response> {
  const app = await readApp(session.appID);
  if (!app) return refuse('app-not-recognized');
  const data: WindowSession = { ...session, sessionID, appName: app.name };
  return Response.json({ data, message: 'The session is open' });
}

async function answerVaultRoute(
  { vault }: EnclaveDependencies,
  pathname: string,
  { appID, userID, recordID: sessionRecordID }: StoredSession,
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
    const { wrappedUserShare } = input;
    if (!sessionRecordID || !firstMethods || !isShortText(wrappedUserShare)) {
      return refuse('malformed');
    }
    const context = { ...user, recordID: sessionRecordID };
    return reply(await finishRecord(vault, { context, wrappedUserShare, firstMethods }));
  }
  const newMethod = parseUnlockMethod(input.newMethod);
  if (!newMethod || !isShortText(input.manageToken)) return refuse('malformed');
  return reply(await addUnlockMethod(vault, user, input.manageToken, newMethod));
}

function reply(data: unknown): Response {
  return Response.json({ data, message: 'Done' });
}
