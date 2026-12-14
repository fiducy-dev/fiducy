import { beforeEach, describe, expect, it } from 'bun:test';

import { isRecentSignIn } from '../src/lib/common';
import { RECENT_SIGN_IN_MILLISECONDS, SIGN_IN_AGAIN_MESSAGE } from '../src/lib/constants';
import { GATEWAY_TOKEN, SIGN_IN_MESSAGE, callAsGateway, callRoute } from './doors';
import { appKeysRoute, appRoute, appUsageRoute, appsRoute } from './doors';
import { signIn, startControlPlane } from './doors';
import { CHAT_SETTINGS, OTHER_OWNER_ID, OWNER_ID } from './fixtures';

let appID = '';

function listApps() {
  return callRoute(appsRoute.GET, '/api/apps');
}

function readApp() {
  return callRoute(appRoute.GET, `/api/apps/${appID}`, undefined, { appID });
}

function readUsage() {
  return callRoute(appUsageRoute.GET, `/api/apps/${appID}/usage`, undefined, { appID });
}

function deleteApp() {
  return callRoute(appRoute.DELETE, `/api/apps/${appID}`, { method: 'DELETE' }, { appID });
}

function revokeEveryKey() {
  const path = `/api/apps/${appID}/keys`;
  return callRoute(appKeysRoute.DELETE, path, { method: 'DELETE' }, { appID });
}

beforeEach(async () => {
  appID = await startControlPlane();
});

describe('the owner door into the dashboard', () => {
  it('lists the apps of the owner who is signed in', async () => {
    signIn(OWNER_ID);
    const answer = await listApps();
    expect(answer.status).toBe(200);
    expect(answer.data).toMatchObject([{ appID, name: CHAT_SETTINGS.name }]);
  });

  it('refuses app management with no session', async () => {
    expect(await listApps()).toMatchObject({ status: 401, message: SIGN_IN_MESSAGE });
  });

  it('refuses app management to a caller holding only the gateway token', async () => {
    const answer = await callAsGateway(appsRoute.GET, '/api/apps', GATEWAY_TOKEN);
    expect(answer.status).toBe(401);
  });

  it('hides another owner app and its usage behind a not found', async () => {
    signIn(OTHER_OWNER_ID);
    expect((await readApp()).status).toBe(404);
    expect((await readUsage()).status).toBe(404);
    expect((await listApps()).data).toEqual([]);
  });
});

describe('the recent sign-in door', () => {
  const staleSignIn = () => new Date(Date.now() - RECENT_SIGN_IN_MILLISECONDS - 1000);
  const nearlyStaleSignIn = () => new Date(Date.now() - RECENT_SIGN_IN_MILLISECONDS + 2000);

  it('revokes every key for an owner who signed in just now', async () => {
    signIn(OWNER_ID);
    const answer = await revokeEveryKey();
    expect(answer.status).toBe(200);
    expect(answer.data).toEqual({ revokedCount: 0, failedCount: 0 });
  });

  it('still accepts a sign-in from just inside the window', async () => {
    signIn(OWNER_ID, nearlyStaleSignIn());
    expect((await revokeEveryKey()).status).toBe(200);
  });

  it('puts the edge of the window at five minutes to the millisecond', () => {
    const now = Date.parse('2026-12-15T00:05:00.000Z');
    const signedInAt = new Date(now - RECENT_SIGN_IN_MILLISECONDS);
    expect(isRecentSignIn(signedInAt, now)).toBe(true);
    expect(isRecentSignIn(new Date(signedInAt.getTime() - 1), now)).toBe(false);
  });

  it('refuses a sign-in older than the window and says to sign in again', async () => {
    signIn(OWNER_ID, staleSignIn());
    expect(await revokeEveryKey()).toMatchObject({
      status: 401,
      message: SIGN_IN_AGAIN_MESSAGE
    });
  });

  it('refuses a delete with no session', async () => {
    expect(await deleteApp()).toMatchObject({ status: 401, message: SIGN_IN_MESSAGE });
  });

  it('leaves the app in place when a stale sign-in tries to delete it', async () => {
    signIn(OWNER_ID, staleSignIn());
    expect((await deleteApp()).status).toBe(401);
    signIn(OWNER_ID);
    expect((await readApp()).status).toBe(200);
  });

  it('refuses another owner app even with a fresh sign-in', async () => {
    signIn(OTHER_OWNER_ID);
    expect((await revokeEveryKey()).status).toBe(404);
  });
});
