import { sealHandle } from '@fiducy/app-share/enclave';
import type { Bytes, Result } from '@fiducy/core';
import { fail, succeed } from '@fiducy/core';
import { bindToSession, decodeConnectRequest, encodeConnectedKey } from '@fiducy/enclave-channel';
import { decodeTicketRequest, encodeIssuedTicket, openMessage } from '@fiducy/enclave-channel';
import { decodeBase64URL, hashBytes, sealMessage } from '@fiducy/enclave-channel';
import type { SealedMessageBinding } from '@fiducy/enclave-channel';
import { startRecord } from '@fiducy/fiducy-share';

import { endSession, fixSessionRecord, readSession } from './sessions.ts';
import { issueTicket } from './ticket.ts';
import type { EnclaveDependencies, FailureCode } from './types.ts';

export async function connectKey(
  dependencies: EnclaveDependencies,
  sessionID: string,
  message: Bytes
): Promise<Result<Bytes, FailureCode>> {
  const { vault, enclaveKeyPair, providerRegistry, appKeys } = dependencies;
  const stored = await readSession(vault.records, sessionID);
  if (stored?.recordID !== null) return fail('session-not-found');
  const { appID, userID } = stored;
  const session = { sessionID, appID, userID };

  const opened = await openMessage(enclaveKeyPair, message, bindToSession('connect', session));
  if (!opened.ok) return fail(toFailureCode(opened.error));
  const request = decodeConnectRequest(opened.value);
  opened.value.fill(0);
  if (!request) return fail('malformed');
  if (!Object.hasOwn(providerRegistry, request.provider)) return fail('unknown-provider');
  const appKey = await appKeys.readApproved(appID);
  if (!appKey.ok) return appKey;
  const appPublicKey = decodeBase64URL(appKey.value?.publicKey ?? '');
  if (!appPublicKey?.length) return fail('app-key-not-approved');

  const user = { appID, userID };
  const started = await startRecord(vault, user, request.provider, request.apiKey);
  const { recordID, appShare, userShare } = started;
  const handle = await sealHandle(appPublicKey, appShare, { ...user, recordID });
  appShare.fill(0);
  if (!(await fixSessionRecord(vault.records, sessionID, recordID))) {
    userShare.fill(0);
    return fail('session-not-found');
  }
  const reply = encodeConnectedKey({ recordID, handle, userShare });
  userShare.fill(0);
  return sealReply(request.replyPublicKey, reply, bindToSession('connected key', session));
}

export async function giveTicket(
  { vault, enclaveKeyPair, ticketKeys }: EnclaveDependencies,
  sessionID: string,
  recordID: string,
  message: Bytes
): Promise<Result<Bytes, FailureCode>> {
  const stored = await readSession(vault.records, sessionID);
  if (!stored?.recordID || stored.recordID !== recordID) return fail('session-not-found');
  const { appID, userID } = stored;
  const session = { sessionID, appID, userID };

  const binding = bindToSession('ticket request', session, recordID);
  const opened = await openMessage(enclaveKeyPair, message, binding);
  if (!opened.ok) return fail(toFailureCode(opened.error));
  const request = decodeTicketRequest(opened.value);
  opened.value.fill(0);
  if (!request) return fail('malformed');

  const { userShare, replyPublicKey } = request;
  const issued = await issueTicket(ticketKeys, { appID, userID, recordID }, userShare);
  userShare.fill(0);
  if (!issued.ok) return issued;
  if (!(await endSession(vault.records, sessionID))) return fail('session-not-found');
  const replyBinding = bindToSession('issued ticket', session, recordID);
  return sealReply(replyPublicKey, encodeIssuedTicket(issued.value), replyBinding);
}

async function sealReply(
  publicKey: Bytes,
  reply: Bytes,
  binding: SealedMessageBinding
): Promise<Result<Bytes, FailureCode>> {
  try {
    return succeed(
      await sealMessage({ id: await hashBytes(publicKey), publicKey }, reply, binding)
    );
  } catch {
    return fail('malformed');
  }
}

function toFailureCode(error: string): FailureCode {
  return error === 'unknown_key' ? 'unknown-enclave-key' : 'malformed';
}
