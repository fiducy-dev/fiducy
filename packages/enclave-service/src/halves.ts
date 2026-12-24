import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { bindToRequest, decodeUserHalf, isSealedTo, openMessage } from '@fiducy/enclave-channel';
import type { ItemStore } from '@fiducy/fiducy-share';

import { refuse } from './failures.ts';
import { openTicket } from './ticket.ts';
import { TICKET_MILLISECONDS } from './ticketKey.ts';
import type { EnclaveDependencies, FailureCode, HalfMatcher, Side, UserHalf } from './types.ts';

const BEARER_PATTERN = /^Bearer (.+)$/i;

export async function acceptUserHalf(
  dependencies: EnclaveDependencies,
  matcher: HalfMatcher,
  requestID: string,
  request: Request,
  message: Bytes
): Promise<Response> {
  if (!isSealedTo(dependencies.enclaveKeyPair, message)) return refuse('unknown-enclave-key');
  const opened = await openUserHalf(dependencies, requestID, message);
  const half = await checkPageOrigin(dependencies, request.headers, opened);
  if (half.ok && !(await claimRequestID(dependencies.vault.records, requestID, 'user'))) {
    return refuse('request-id-used');
  }
  return matcher.submit(requestID, 'user', half, request.signal);
}

export async function acceptAppHalf(
  { enclaveKeyPair, authenticateApp, vault }: EnclaveDependencies,
  matcher: HalfMatcher,
  requestID: string,
  request: Request,
  sealed: Bytes
): Promise<Response> {
  const appID = await authenticateApp(readAppSecret(request.headers));
  if (!appID) return refuse('app-not-recognized');
  if (!isSealedTo(enclaveKeyPair, sealed)) return refuse('unknown-enclave-key');
  if (!(await claimRequestID(vault.records, requestID, 'app'))) return refuse('request-id-used');
  return matcher.submit(requestID, 'app', { appID, sealed }, request.signal);
}

export function readAppSecret(headers: Headers): string {
  return BEARER_PATTERN.exec(headers.get('authorization') ?? '')?.[1] ?? '';
}

async function openUserHalf(
  { enclaveKeyPair, ticketKeys }: EnclaveDependencies,
  requestID: string,
  message: Bytes
): Promise<Result<UserHalf, FailureCode>> {
  const opened = await openMessage(enclaveKeyPair, message, bindToRequest(requestID));
  const content = opened.ok ? decodeUserHalf(opened.value) : null;
  if (!content) return fail('malformed');
  const ticket = await openTicket(ticketKeys, content.ticket);
  return ticket.ok ? succeed({ ticket: ticket.value, call: content.call }) : ticket;
}

async function checkPageOrigin(
  { readApp }: EnclaveDependencies,
  headers: Headers,
  half: Result<UserHalf, FailureCode>
): Promise<Result<UserHalf, FailureCode>> {
  if (!half.ok) return half;
  const { appID, userShare } = half.value.ticket;
  const app = await readApp(appID);
  if (app?.allowedOrigins.includes(headers.get('origin') ?? '')) return half;
  userShare.fill(0);
  return fail(app ? 'origin-not-allowed' : 'app-not-recognized');
}

async function claimRequestID(items: ItemStore, requestID: string, side: Side): Promise<boolean> {
  const expiresAt = new Date(Date.now() + TICKET_MILLISECONDS);
  return items.create(JSON.stringify(['request-id', requestID, side]), 'used', expiresAt);
}
