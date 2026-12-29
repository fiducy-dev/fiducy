import type { Bytes } from '@fiducy/core';

import { decodeFields, decodeJSON, decodeText, encodeFields } from './encoding.ts';
import { encodeJSON, encodeText } from './encoding.ts';
import { decodeProviderCall, encodeProviderCall, isObject, isText } from './providerCall.ts';
import { SHARE_LENGTH } from './types.ts';
import type { ConnectRequest, ConnectSession, ConnectedKey, IssuedTicket } from './types.ts';
import type { SealedMessageBinding, TicketRequest, UserHalfContent } from './types.ts';
import type { WindowSession } from './types.ts';

export const CONNECT_ROUTE = '/connect';
export const TICKET_ROUTE = '/ticket';
export const USER_HALF_ROUTE = '/user-half';
export const SESSIONS_ROUTE = '/sessions';
export const SESSION_ROUTE = '/session';
export const VAULT_ROUTES = {
  challenge: '/vault/challenge',
  unlock: '/vault/unlock',
  finish: '/vault/finish',
  methods: '/vault/methods',
  listMethods: '/vault/methods/list',
  removeMethod: '/vault/methods/remove',
  deleteRecord: '/vault/record/delete'
} as const;
export const SESSION_ID_HEADER = 'x-fiducy-session-id';
export const RECORD_ID_HEADER = 'x-fiducy-record-id';

export function bindToSession(
  label: 'connect' | 'connected key' | 'ticket request' | 'issued ticket',
  { sessionID, appID, userID }: ConnectSession,
  recordID = ''
): SealedMessageBinding {
  return { label: `fiducy ${label}`, ids: [sessionID, appID, userID, recordID] };
}

export function bindToWindow(
  label: 'window session request' | 'window session',
  sessionID: string
): SealedMessageBinding {
  return { label: `fiducy ${label}`, ids: [sessionID] };
}

export function bindToRequest(requestID: string): SealedMessageBinding {
  return { label: 'fiducy user half', ids: [requestID] };
}

export function encodeConnectRequest({ provider, apiKey, replyPublicKey }: ConnectRequest): Bytes {
  return encodeFields([encodeText(provider), encodeText(apiKey), replyPublicKey]);
}

export function decodeConnectRequest(bytes: Bytes): ConnectRequest | null {
  const [provider, apiKey, replyPublicKey, ...extra] = decodeFields(bytes) ?? [];
  if (!provider || !apiKey?.length || !replyPublicKey || extra.length > 0) return null;
  return { provider: decodeText(provider), apiKey: decodeText(apiKey), replyPublicKey };
}

export function encodeConnectedKey(connected: ConnectedKey): Bytes {
  const { recordID, handle, userShare, finishToken } = connected;
  return encodeFields([
    encodeText(recordID),
    encodeText(handle),
    userShare,
    encodeText(finishToken)
  ]);
}

export function decodeConnectedKey(bytes: Bytes): ConnectedKey | null {
  const [recordID, handle, userShare, finishToken, ...extra] = decodeFields(bytes) ?? [];
  if (!recordID || !handle || userShare?.length !== SHARE_LENGTH) return null;
  if (!finishToken || extra.length > 0) return null;
  return {
    recordID: decodeText(recordID),
    handle: decodeText(handle),
    userShare,
    finishToken: decodeText(finishToken)
  };
}

export function decodeWindowSession(bytes: Bytes): WindowSession | null {
  const session = decodeJSON(bytes);
  if (!isObject(session)) return null;
  const { sessionID, appID, userID, recordID, pageOrigin, appName } = session;
  if (!isText(sessionID) || !isText(appID) || !isText(userID)) return null;
  if (!isText(pageOrigin) || !isText(appName)) return null;
  if (recordID !== null && !isText(recordID)) return null;
  return { sessionID, appID, userID, recordID, pageOrigin, appName };
}

export function encodeTicketRequest({ userShare, replyPublicKey }: TicketRequest): Bytes {
  return encodeFields([userShare, replyPublicKey]);
}

export function decodeTicketRequest(bytes: Bytes): TicketRequest | null {
  const [userShare, replyPublicKey, ...extra] = decodeFields(bytes) ?? [];
  if (userShare?.length !== SHARE_LENGTH || !replyPublicKey || extra.length > 0) return null;
  return { userShare, replyPublicKey };
}

export function encodeIssuedTicket(issued: IssuedTicket): Bytes {
  return encodeJSON(issued);
}

export function decodeIssuedTicket(bytes: Bytes): IssuedTicket | null {
  const issued = decodeJSON(bytes);
  if (!isObject(issued)) return null;
  const { ticket, ticketID, expiresAt } = issued;
  if (!isText(ticket) || !isText(ticketID) || typeof expiresAt !== 'number') return null;
  return { ticket, ticketID, expiresAt };
}

export function encodeUserHalf({ ticket, call }: UserHalfContent): Bytes {
  return encodeFields([encodeText(ticket), ...(call ? encodeProviderCall(call) : [])]);
}

export function decodeUserHalf(bytes: Bytes): UserHalfContent | null {
  const [encodedTicket, encodedCall, body, ...extra] = decodeFields(bytes) ?? [];
  if (!encodedTicket || extra.length > 0) return null;
  const ticket = decodeText(encodedTicket);
  if (!encodedCall) return { ticket, call: null };
  const call = body ? decodeProviderCall(encodedCall, body) : null;
  return call ? { ticket, call } : null;
}
