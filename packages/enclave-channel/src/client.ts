import { GATEWAY_ERROR_HEADER, GATEWAY_FAILURE_ERROR, fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { CONNECT_ROUTE, RECORD_ID_HEADER, SESSION_ID_HEADER, TICKET_ROUTE } from './messages.ts';
import { USER_HALF_ROUTE, bindToRequest, bindToSession, encodeUserHalf } from './messages.ts';
import { SESSION_ROUTE, bindToWindow, decodeWindowSession } from './messages.ts';
import { decodeConnectedKey, decodeIssuedTicket, encodeConnectRequest } from './messages.ts';
import { encodeTicketRequest } from './messages.ts';
import { REQUEST_ID_HEADER, postSealed } from './postSealed.ts';
import { KEY_PAIR_SEED_LENGTH, createKeyPairFromSeed } from './seal.ts';
import { openMessage, sealMessage } from './sealedMessage.ts';
import type { ConnectSession, ConnectedKey, EnclaveConnection, IssuedTicket } from './types.ts';
import type { SealedMessageBinding, SealingKeyPair, SendUserHalfInput } from './types.ts';
import type { WindowSession } from './types.ts';

const REQUEST_ID_LENGTH = 16;

export function createRequestID(): string {
  return encodeBase64URL(generateRandomBytes(REQUEST_ID_LENGTH));
}

export async function openSession(
  connection: EnclaveConnection,
  sessionID: string
): Promise<Result<WindowSession, string>> {
  const replyKeyPair = await createReplyKeyPair();
  const response = await postSealed({
    ...connection,
    route: SESSION_ROUTE,
    headers: { [SESSION_ID_HEADER]: sessionID },
    seal: (enclaveKey) => {
      const binding = bindToWindow('window session request', sessionID);
      return sealMessage(enclaveKey, replyKeyPair.publicKey.slice(), binding);
    }
  });
  const binding = bindToWindow('window session', sessionID);
  return readReply(response, replyKeyPair, binding, decodeWindowSession);
}

export async function connectKey(
  connection: EnclaveConnection,
  session: ConnectSession,
  provider: string,
  apiKey: string
): Promise<Result<ConnectedKey, string>> {
  const replyKeyPair = await createReplyKeyPair();
  const { publicKey: replyPublicKey } = replyKeyPair;
  const response = await postSealed({
    ...connection,
    route: CONNECT_ROUTE,
    headers: { [SESSION_ID_HEADER]: session.sessionID },
    seal: (enclaveKey) => {
      const content = encodeConnectRequest({ provider, apiKey, replyPublicKey });
      return sealMessage(enclaveKey, content, bindToSession('connect', session));
    }
  });
  const binding = bindToSession('connected key', session);
  return readReply(response, replyKeyPair, binding, decodeConnectedKey);
}

export async function requestTicket(
  connection: EnclaveConnection,
  session: ConnectSession,
  recordID: string,
  userShare: Bytes
): Promise<Result<IssuedTicket, string>> {
  const replyKeyPair = await createReplyKeyPair();
  const { publicKey: replyPublicKey } = replyKeyPair;
  try {
    const response = await postSealed({
      ...connection,
      route: TICKET_ROUTE,
      headers: { [SESSION_ID_HEADER]: session.sessionID, [RECORD_ID_HEADER]: recordID },
      seal: (enclaveKey) => {
        const content = encodeTicketRequest({ userShare, replyPublicKey });
        return sealMessage(enclaveKey, content, bindToSession('ticket request', session, recordID));
      }
    });
    const binding = bindToSession('issued ticket', session, recordID);
    return await readReply(response, replyKeyPair, binding, decodeIssuedTicket);
  } finally {
    userShare.fill(0);
  }
}

export async function sendUserHalf(
  connection: EnclaveConnection,
  { ticket, requestID, call, signal }: SendUserHalfInput
): Promise<Response> {
  return postSealed({
    ...connection,
    route: USER_HALF_ROUTE,
    headers: { [REQUEST_ID_HEADER]: requestID },
    signal,
    seal: (enclaveKey) =>
      sealMessage(enclaveKey, encodeUserHalf({ ticket, call }), bindToRequest(requestID))
  });
}

async function createReplyKeyPair(): Promise<SealingKeyPair> {
  return createKeyPairFromSeed(generateRandomBytes(KEY_PAIR_SEED_LENGTH));
}

async function readReply<Reply>(
  response: Response,
  replyKeyPair: SealingKeyPair,
  binding: SealedMessageBinding,
  decode: (bytes: Bytes) => Reply | null
): Promise<Result<Reply, string>> {
  if (!response.ok) {
    return fail(response.headers.get(GATEWAY_ERROR_HEADER) ?? GATEWAY_FAILURE_ERROR);
  }
  const message = new Uint8Array(await response.arrayBuffer());
  const opened = await openMessage(replyKeyPair, message, binding);
  if (!opened.ok) return opened;
  const reply = decode(opened.value);
  opened.value.fill(0);
  return reply ? succeed(reply) : fail('malformed');
}
