import type { Bytes, Result } from '@fiducy/core';
import { APP_KEY_CHALLENGE_ROUTE, createKeyFingerprint } from '@fiducy/enclave-channel';
import { decodeBase64URL, decodeJSON, isObject } from '@fiducy/enclave-channel';

import { finishRegistration, startRegistration } from './appKeyRegistration.ts';
import { refuse } from './failures.ts';
import { readAppSecret } from './halves.ts';
import type { AppKeySummary, EnclaveDependencies, FailureCode, StoredAppKey } from './types.ts';

export async function answerAppKeyRoute(
  { authenticateApp, appKeys }: EnclaveDependencies,
  request: Request,
  pathname: string,
  message: Bytes
): Promise<Response> {
  const appID = await authenticateApp(readAppSecret(request.headers));
  if (!appID) return refuse('app-not-recognized');
  const input = decodeJSON(message);
  if (!isObject(input)) return refuse('malformed');
  const isStart = pathname === APP_KEY_CHALLENGE_ROUTE;
  return reply(await (isStart ? startRegistration : finishRegistration)(appKeys, appID, input));
}

export async function answerDashboardRoute(
  { isDashboard, appKeys }: EnclaveDependencies,
  request: Request,
  appID: string
): Promise<Response> {
  if (!isDashboard(request.headers)) return refuse('dashboard-not-recognized');
  const [approved, pending] = await Promise.all([
    appKeys.readApproved(appID),
    appKeys.readPending(appID)
  ]);
  if (!approved.ok) return refuse(approved.error);
  if (!pending.ok) return refuse(pending.error);
  const summary = {
    approved: await summarize(approved.value),
    pending: await summarize(pending.value)
  };
  if (request.method === 'GET') return Response.json({ data: summary, message: 'The app key' });

  const input = decodeJSON(new Uint8Array(await request.arrayBuffer()));
  if (!isObject(input)) return refuse('malformed');
  if (!pending.value || input.fingerprint !== summary.pending?.fingerprint) {
    return refuse('app-key-changed');
  }
  return reply(await appKeys.approve(appID, pending.value.publicKey));
}

async function summarize(appKey: StoredAppKey | null): Promise<AppKeySummary | null> {
  if (!appKey) return null;
  const publicKey = decodeBase64URL(appKey.publicKey) ?? new Uint8Array();
  return { fingerprint: await createKeyFingerprint(publicKey), savedAt: appKey.savedAt };
}

function reply(result: Result<unknown, FailureCode>): Response {
  if (!result.ok) return refuse(result.error);
  return Response.json({ data: result.value, message: 'Done' });
}
