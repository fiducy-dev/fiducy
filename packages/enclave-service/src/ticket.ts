import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { SHARE_LENGTH, decodeFields, decodeJSON, decodeText } from '@fiducy/enclave-channel';
import {
  decodeVersionedText,
  encodeAssociatedData,
  encodeBase64URL
} from '@fiducy/enclave-channel';
import { encodeFields, encodeJSON, encodeText, encodeVersionedText } from '@fiducy/enclave-channel';
import { generateRandomBytes } from '@fiducy/enclave-channel';
import type { IssuedTicket } from '@fiducy/enclave-channel';
import type { ItemStore, RecordContext } from '@fiducy/fiducy-share';

import { TICKET_MILLISECONDS, currentTicketPeriod } from './ticketKey.ts';
import type { TicketContent, TicketFailure, TicketKeySource } from './types.ts';

const TICKET_PREFIX = 'fiducy_ticket_';
const TICKET_LABEL = 'fiducy ticket';
const TICKET_ID_LENGTH = 16;
const NONCE_LENGTH = 12;
const MAXIMUM_TICKET_LENGTH = 16 * 1024;

export async function issueTicket(
  ticketKeys: TicketKeySource,
  { appID, userID, recordID }: RecordContext,
  userShare: Bytes
): Promise<Result<IssuedTicket, TicketFailure>> {
  const period = currentTicketPeriod();
  const ticketKey = await ticketKeys.read(period);
  if (!ticketKey.ok) return fail('key-service-unavailable');

  const ticketID = encodeBase64URL(generateRandomBytes(TICKET_ID_LENGTH));
  const expiresAt = Date.now() + TICKET_MILLISECONDS;
  const details = encodeJSON({ appID, userID, recordID, ticketID, expiresAt });
  const plaintext = encodeFields([details, userShare]);
  const nonce = generateRandomBytes(NONCE_LENGTH);
  const encodedPeriod = encodeText(String(period));
  const algorithm = createAlgorithm(encodedPeriod, nonce);
  const ciphertext = await crypto.subtle.encrypt(algorithm, ticketKey.value, plaintext);
  plaintext.fill(0);
  const fields = [encodedPeriod, nonce, new Uint8Array(ciphertext)];
  return succeed({ ticket: encodeVersionedText(TICKET_PREFIX, fields), ticketID, expiresAt });
}

export async function openTicket(
  ticketKeys: TicketKeySource,
  ticket: string
): Promise<Result<TicketContent, TicketFailure>> {
  if (ticket.length > MAXIMUM_TICKET_LENGTH) return fail('ticket-invalid');
  const decoded = decodeVersionedText(TICKET_PREFIX, ticket);
  const [encodedPeriod, nonce, ciphertext, ...extra] = decoded.ok ? decoded.value : [];
  if (!encodedPeriod || !nonce || !ciphertext || extra.length > 0) return fail('ticket-invalid');

  const ticketKey = await ticketKeys.read(Number(decodeText(encodedPeriod)));
  if (!ticketKey.ok) {
    const isExpired = ticketKey.error === 'no_ticket_key';
    return fail(isExpired ? 'ticket-expired' : 'key-service-unavailable');
  }
  const plaintext = await decrypt(ticketKey.value, encodedPeriod, nonce, ciphertext);
  const [details, userShare] = (plaintext && decodeFields(plaintext)) ?? [];
  plaintext?.fill(0);
  if (!details || userShare?.length !== SHARE_LENGTH) return fail('ticket-invalid');

  const content = { ...(decodeJSON(details) as Omit<TicketContent, 'userShare'>), userShare };
  if (content.expiresAt > Date.now()) return succeed(content);
  userShare.fill(0);
  return fail('ticket-expired');
}

export async function revokeTicket(
  items: ItemStore,
  appID: string,
  ticketID: string
): Promise<void> {
  const expiresAt = new Date(Date.now() + TICKET_MILLISECONDS);
  await items.create(revokedTicketKey(appID, ticketID), 'revoked', expiresAt);
}

export async function isTicketRevoked(
  items: ItemStore,
  { appID, ticketID }: TicketContent
): Promise<boolean> {
  return (await items.read(revokedTicketKey(appID, ticketID))) !== null;
}

async function decrypt(key: CryptoKey, period: Bytes, nonce: Bytes, ciphertext: Bytes) {
  try {
    const algorithm = createAlgorithm(period, nonce);
    return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext));
  } catch {
    return null;
  }
}

function createAlgorithm(period: Bytes, nonce: Bytes): AesGcmParams {
  const additionalData = encodeAssociatedData(TICKET_LABEL, period, []);
  return { name: 'AES-GCM', iv: nonce, additionalData };
}

function revokedTicketKey(appID: string, ticketID: string): string {
  return JSON.stringify(['revoked-ticket', appID, ticketID]);
}
