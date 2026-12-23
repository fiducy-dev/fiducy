import { APP_HALF_ROUTE } from '@fiducy/app-share/enclave';
import { GATEWAY_ERROR_HEADER } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { CONNECT_ROUTE, ENCLAVE_KEY_ROUTE, RECORD_ID_HEADER } from '@fiducy/enclave-channel';
import { REQUEST_ID_HEADER, SESSION_ID_HEADER, TICKET_ROUTE } from '@fiducy/enclave-channel';
import { USER_HALF_ROUTE, encodeBase64URL } from '@fiducy/enclave-channel';

import { answerCall } from './call.ts';
import { connectKey, giveTicket } from './connect.ts';
import { refuse } from './failures.ts';
import { acceptAppHalf, acceptUserHalf, readAppSecret } from './halves.ts';
import { createHalfMatcher } from './matcher.ts';
import { revokeTicket } from './ticket.ts';
import type { EnclaveDependencies, FailureCode, HalfMatcher } from './types.ts';

const MATCH_MILLISECONDS = 30_000;
const MAXIMUM_MESSAGE_BYTES = 32 * 1024 * 1024;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const TICKET_ID_ROUTE_PATTERN = /^\/tickets\/([A-Za-z0-9_-]{22})$/;
const BROWSER_ROUTES = [ENCLAVE_KEY_ROUTE, CONNECT_ROUTE, TICKET_ROUTE, USER_HALF_ROUTE];
const BROWSER_HEADERS = ['content-type', REQUEST_ID_HEADER, SESSION_ID_HEADER, RECORD_ID_HEADER];

export function createEnclaveService(
  dependencies: EnclaveDependencies
): (request: Request) => Promise<Response | null> {
  const matcher = createHalfMatcher(
    (requestID, halves) => answerCall(dependencies, requestID, halves),
    dependencies.matchMilliseconds ?? MATCH_MILLISECONDS
  );
  return async (request) => {
    const { pathname } = new URL(request.url);
    const isBrowserRoute = BROWSER_ROUTES.includes(pathname);
    if (isBrowserRoute && request.method === 'OPTIONS') return allowBrowser(new Response());
    const response = await routeRequest(dependencies, matcher, request, pathname);
    return response && isBrowserRoute ? allowBrowser(response) : response;
  };
}

async function routeRequest(
  dependencies: EnclaveDependencies,
  matcher: HalfMatcher,
  request: Request,
  pathname: string
): Promise<Response | null> {
  if (request.method === 'GET' && pathname === ENCLAVE_KEY_ROUTE) {
    const publicKey = encodeBase64URL(dependencies.enclaveKeyPair.publicKey);
    return Response.json({ data: { publicKey }, message: 'The key to seal messages to' });
  }
  const ticketID = TICKET_ID_ROUTE_PATTERN.exec(pathname)?.[1];
  if (request.method === 'DELETE' && ticketID) return revoke(dependencies, request, ticketID);
  const isMessageRoute = [...BROWSER_ROUTES, APP_HALF_ROUTE].includes(pathname);
  if (request.method !== 'POST' || !isMessageRoute) return null;

  const message = await readMessage(request);
  if (!message) return refuse('malformed');
  const sessionID = request.headers.get(SESSION_ID_HEADER) ?? '';
  if (pathname === CONNECT_ROUTE) {
    return respondWithBytes(await connectKey(dependencies, sessionID, message));
  }
  if (pathname === TICKET_ROUTE) {
    const recordID = request.headers.get(RECORD_ID_HEADER) ?? '';
    return respondWithBytes(await giveTicket(dependencies, sessionID, recordID, message));
  }
  const requestID = request.headers.get(REQUEST_ID_HEADER) ?? '';
  if (!REQUEST_ID_PATTERN.test(requestID)) return refuse('malformed');
  return pathname === USER_HALF_ROUTE
    ? acceptUserHalf(dependencies, matcher, requestID, message, request.signal)
    : acceptAppHalf(dependencies, matcher, requestID, request, message);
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

async function readMessage(request: Request): Promise<Bytes | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAXIMUM_MESSAGE_BYTES) return null;
  const message = new Uint8Array(await request.arrayBuffer());
  return message.length <= MAXIMUM_MESSAGE_BYTES ? message : null;
}

function respondWithBytes(result: Result<Bytes, FailureCode>): Response {
  if (!result.ok) return refuse(result.error);
  return new Response(result.value, { headers: { 'content-type': 'application/octet-stream' } });
}

function allowBrowser(response: Response): Response {
  response.headers.set('access-control-allow-origin', '*');
  response.headers.set('access-control-allow-headers', BROWSER_HEADERS.join(', '));
  response.headers.set('access-control-expose-headers', GATEWAY_ERROR_HEADER);
  response.headers.set('access-control-max-age', '7200');
  response.headers.set('cache-control', 'no-store');
  return response;
}
