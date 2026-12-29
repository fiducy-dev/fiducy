import { APP_HALF_ROUTE } from '@fiducy/app-share/enclave';
import { GATEWAY_ERROR_HEADER } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { APP_KEY_CHALLENGE_ROUTE, APP_KEY_ROUTE } from '@fiducy/enclave-channel';
import { CONNECT_ROUTE, ENCLAVE_KEY_ROUTE, RECORD_ID_HEADER } from '@fiducy/enclave-channel';
import { REQUEST_ID_HEADER, SESSION_ID_HEADER, TICKET_ROUTE } from '@fiducy/enclave-channel';
import { SESSIONS_ROUTE, SESSION_ROUTE, USER_HALF_ROUTE } from '@fiducy/enclave-channel';
import { VAULT_ROUTES, encodeBase64URL } from '@fiducy/enclave-channel';

import { answerAppKeyRoute, answerDashboardRoute } from './appKeyRoutes.ts';
import { answerCall } from './call.ts';
import { connectKey, describeSession, giveTicket } from './connect.ts';
import { refuse } from './failures.ts';
import { acceptAppHalf, acceptUserHalf, readAppSecret } from './halves.ts';
import { createHalfMatcher } from './matcher.ts';
import { createMessageReader } from './messageReader.ts';
import { revokeTicket } from './ticket.ts';
import type { EnclaveDependencies, FailureCode, HalfMatcher, MessageReader } from './types.ts';
import { answerWindowRoute } from './windowRoutes.ts';

const MATCH_MILLISECONDS = 30_000;
const MAXIMUM_MESSAGE_BYTES = 64 * 1024;
const MAXIMUM_HALF_BYTES = 8 * 1024 * 1024;
const MAXIMUM_SENDER_BYTES = 32 * 1024 * 1024;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const TICKET_ID_ROUTE_PATTERN = /^\/tickets\/([A-Za-z0-9_-]{22})$/;
const APP_ID_ROUTE_PATTERN = /^\/apps\/([A-Za-z0-9_-]{1,64})\/key$/;
const APP_KEY_ROUTES = [APP_KEY_ROUTE, APP_KEY_CHALLENGE_ROUTE];
const VAULT_PATHS: string[] = Object.values(VAULT_ROUTES);
const WINDOW_ROUTES = [SESSION_ROUTE, CONNECT_ROUTE, TICKET_ROUTE, ...VAULT_PATHS];
const PAGE_ROUTES = [ENCLAVE_KEY_ROUTE, USER_HALF_ROUTE];
const BROWSER_HEADERS = ['content-type', REQUEST_ID_HEADER, SESSION_ID_HEADER, RECORD_ID_HEADER];

export function createEnclaveService(
  dependencies: EnclaveDependencies
): (request: Request) => Promise<Response | null> {
  const matcher = createHalfMatcher(
    (requestID, halves) => answerCall(dependencies, requestID, halves),
    dependencies.matchMilliseconds ?? MATCH_MILLISECONDS
  );
  const readMessage = createMessageReader(MAXIMUM_MESSAGE_BYTES, MAXIMUM_SENDER_BYTES);
  return async (request) => {
    const { pathname } = new URL(request.url);
    const { windowOrigin } = dependencies.vault;
    const isWindowRoute = WINDOW_ROUTES.includes(pathname);
    const allowedOrigin = isWindowRoute ? windowOrigin : '*';
    const isBrowserRoute = isWindowRoute || PAGE_ROUTES.includes(pathname);
    if (isBrowserRoute && request.method === 'OPTIONS') {
      return allowBrowser(new Response(), allowedOrigin);
    }
    const origin = request.headers.get('origin');
    if (isWindowRoute && origin !== null && origin !== windowOrigin) {
      return refuse('origin-not-allowed');
    }
    const response = await routeRequest(dependencies, { matcher, readMessage }, request, pathname);
    return response && isBrowserRoute ? allowBrowser(response, allowedOrigin) : response;
  };
}

async function routeRequest(
  dependencies: EnclaveDependencies,
  { matcher, readMessage }: { matcher: HalfMatcher; readMessage: MessageReader },
  request: Request,
  pathname: string
): Promise<Response | null> {
  if (request.method === 'GET' && pathname === ENCLAVE_KEY_ROUTE) {
    const publicKey = encodeBase64URL(dependencies.enclaveKeyPair.publicKey);
    return Response.json({ data: { publicKey }, message: 'The key to seal messages to' });
  }
  const ticketID = TICKET_ID_ROUTE_PATTERN.exec(pathname)?.[1];
  if (request.method === 'DELETE' && ticketID) return revoke(dependencies, request, ticketID);
  const appID = APP_ID_ROUTE_PATTERN.exec(pathname)?.[1];
  if (appID && ['GET', 'POST'].includes(request.method)) {
    return answerDashboardRoute(dependencies, request, appID);
  }
  const isAppKeyRoute = APP_KEY_ROUTES.includes(pathname);
  const messageRoutes = [SESSIONS_ROUTE, ...WINDOW_ROUTES, USER_HALF_ROUTE, APP_HALF_ROUTE];
  const isMessageRoute = messageRoutes.includes(pathname);
  if (request.method !== 'POST' || !(isMessageRoute || isAppKeyRoute)) return null;

  if (pathname === APP_HALF_ROUTE) {
    return receiveAppHalf(dependencies, { matcher, readMessage }, request);
  }
  const isUserHalf = pathname === USER_HALF_ROUTE;
  const maximumBytes = isUserHalf ? MAXIMUM_HALF_BYTES : MAXIMUM_MESSAGE_BYTES;
  return readMessage(request, { maximumBytes, sender: 'pages' }, async (message) => {
    if (!message.ok) return refuse(message.error);
    return answerMessage(dependencies, matcher, request, pathname, message.value);
  });
}

async function receiveAppHalf(
  { enclaveKeyPair, authenticateApp, vault }: EnclaveDependencies,
  { matcher, readMessage }: { matcher: HalfMatcher; readMessage: MessageReader },
  request: Request
): Promise<Response | null> {
  const appID = await authenticateApp(readAppSecret(request.headers));
  if (!appID) return refuse('app-not-recognized');
  const requestID = readRequestID(request);
  if (!requestID) return refuse('malformed');
  const limits = { maximumBytes: MAXIMUM_HALF_BYTES, sender: `app ${appID}` };
  return readMessage(request, limits, async (message) => {
    if (!message.ok) return refuse(message.error);
    const half = { appID, sealed: message.value };
    return acceptAppHalf({ enclaveKeyPair, vault }, matcher, requestID, half, request.signal);
  });
}

function readRequestID(request: Request): string | null {
  const requestID = request.headers.get(REQUEST_ID_HEADER) ?? '';
  return REQUEST_ID_PATTERN.test(requestID) ? requestID : null;
}

async function answerMessage(
  dependencies: EnclaveDependencies,
  matcher: HalfMatcher,
  request: Request,
  pathname: string,
  message: Bytes
): Promise<Response | null> {
  if (APP_KEY_ROUTES.includes(pathname)) {
    return answerAppKeyRoute(dependencies, request, pathname, message);
  }
  const sessionID = request.headers.get(SESSION_ID_HEADER) ?? '';
  if ([SESSIONS_ROUTE, ...VAULT_PATHS].includes(pathname)) {
    return answerWindowRoute(dependencies, request, pathname, sessionID, message);
  }
  if (pathname === SESSION_ROUTE) {
    return respondWithBytes(await describeSession(dependencies, sessionID, message));
  }
  if (pathname === CONNECT_ROUTE) {
    return respondWithBytes(await connectKey(dependencies, sessionID, message));
  }
  if (pathname === TICKET_ROUTE) {
    const recordID = request.headers.get(RECORD_ID_HEADER) ?? '';
    return respondWithBytes(await giveTicket(dependencies, sessionID, recordID, message));
  }
  const requestID = readRequestID(request);
  if (!requestID) return refuse('malformed');
  return acceptUserHalf(dependencies, matcher, requestID, message, request.signal);
}

async function revoke(
  { authenticateApp, vault }: EnclaveDependencies,
  request: Request,
  ticketID: string
): Promise<Response> {
  const appID = await authenticateApp(readAppSecret(request.headers));
  if (!appID) return refuse('app-not-recognized');
  await revokeTicket(vault.records, appID, ticketID);
  return Response.json({ data: null, message: 'The ticket no longer works' });
}

function respondWithBytes(result: Result<Bytes, FailureCode>): Response {
  if (!result.ok) return refuse(result.error);
  return new Response(result.value, { headers: { 'content-type': 'application/octet-stream' } });
}

function allowBrowser(response: Response, allowedOrigin: string): Response {
  response.headers.set('access-control-allow-origin', allowedOrigin);
  response.headers.set('access-control-allow-headers', BROWSER_HEADERS.join(', '));
  response.headers.set('access-control-expose-headers', GATEWAY_ERROR_HEADER);
  response.headers.set('access-control-max-age', '7200');
  response.headers.set('cache-control', 'no-store');
  return response;
}
