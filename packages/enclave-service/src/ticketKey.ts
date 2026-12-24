import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import { generateRandomBytes } from '@fiducy/enclave-channel';
import type { ItemStore, ShareWrapper } from '@fiducy/fiducy-share';

import type { TicketKeyFailure, TicketKeySource } from './types.ts';

export const TICKET_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

const TICKET_KEY_LENGTH = 32;
const TICKET_KEY_OWNER = { appID: 'fiducy', userID: 'fiducy' };

export function currentTicketPeriod(): number {
  return Math.floor(Date.now() / TICKET_MILLISECONDS);
}

export function createTicketKeySource(
  items: ItemStore,
  shareWrapper: ShareWrapper
): TicketKeySource {
  const loaded = new Map<number, Promise<Result<CryptoKey, TicketKeyFailure>>>();

  const read: TicketKeySource['read'] = async (period) => {
    const currentPeriod = currentTicketPeriod();
    if (period !== currentPeriod && period !== currentPeriod - 1) return fail('no_ticket_key');
    for (const oldPeriod of loaded.keys()) {
      if (oldPeriod < currentPeriod - 1) loaded.delete(oldPeriod);
    }
    const loading = loaded.get(period) ?? loadTicketKey(items, shareWrapper, period);
    loaded.set(period, loading);
    try {
      const ticketKey = await loading;
      if (!ticketKey.ok) loaded.delete(period);
      return ticketKey;
    } catch {
      loaded.delete(period);
      return fail('key_service_unavailable');
    }
  };
  return { read };
}

async function loadTicketKey(
  items: ItemStore,
  shareWrapper: ShareWrapper,
  period: number
): Promise<Result<CryptoKey, TicketKeyFailure>> {
  const recordID = `ticket-key-${period}`;
  const context = { ...TICKET_KEY_OWNER, recordID };
  const itemKey = JSON.stringify([recordID]);
  if (!(await items.read(itemKey)) && period === currentTicketPeriod()) {
    const freshKey = generateRandomBytes(TICKET_KEY_LENGTH);
    const wrapped = await shareWrapper.wrap(context, freshKey);
    freshKey.fill(0);
    await items.create(itemKey, wrapped, new Date((period + 2) * TICKET_MILLISECONDS));
  }

  const stored = await items.read(itemKey);
  if (!stored) return fail('no_ticket_key');
  const ticketKey = await shareWrapper.unwrap(context, stored);
  if (!ticketKey.ok) return fail('key_service_unavailable');
  const uses: KeyUsage[] = ['encrypt', 'decrypt'];
  const key = await crypto.subtle.importKey('raw', ticketKey.value, 'AES-GCM', false, uses);
  ticketKey.value.fill(0);
  return succeed(key);
}
