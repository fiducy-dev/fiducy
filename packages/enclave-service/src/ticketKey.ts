import { fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import type { ItemStore, SecretSource } from '@fiducy/fiducy-share';

import type { TicketKeyFailure, TicketKeySource } from './types.ts';

export const TICKET_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

export function currentTicketPeriod(): number {
  return Math.floor(Date.now() / TICKET_MILLISECONDS);
}

export function createTicketKeySource(items: ItemStore, secrets: SecretSource): TicketKeySource {
  const loaded = new Map<number, Promise<Result<CryptoKey, TicketKeyFailure>>>();

  const read: TicketKeySource['read'] = async (period) => {
    const currentPeriod = currentTicketPeriod();
    if (period !== currentPeriod && period !== currentPeriod - 1) return fail('no_ticket_key');
    for (const oldPeriod of loaded.keys()) {
      if (oldPeriod < currentPeriod - 1) loaded.delete(oldPeriod);
    }
    const loading = loaded.get(period) ?? loadTicketKey(items, secrets, period);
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
  secrets: SecretSource,
  period: number
): Promise<Result<CryptoKey, TicketKeyFailure>> {
  const itemKey = JSON.stringify([`ticket-key-${period}`]);
  if (!(await items.read(itemKey)) && period === currentTicketPeriod()) {
    await items.create(
      itemKey,
      await secrets.create(),
      new Date((period + 2) * TICKET_MILLISECONDS)
    );
  }

  const stored = await items.read(itemKey);
  if (!stored) return fail('no_ticket_key');
  const ticketKey = await secrets.open(stored);
  if (!ticketKey.ok) return fail('key_service_unavailable');
  const uses: KeyUsage[] = ['encrypt', 'decrypt'];
  const key = await crypto.subtle.importKey('raw', ticketKey.value, 'AES-GCM', false, uses);
  ticketKey.value.fill(0);
  return succeed(key);
}
