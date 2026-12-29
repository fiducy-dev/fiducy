import type { ItemStore } from '@fiducy/fiducy-share';

import type { SignedItem, TamperCheck } from './types.ts';

const SIGNED_ITEM_LABEL = 'item';

export function createSignedItemStore(items: ItemStore, tamperCheck: TamperCheck): ItemStore {
  async function sign(key: string, value: string, expiresAt: number | null): Promise<string> {
    const check = await tamperCheck.sign([SIGNED_ITEM_LABEL, key, value, String(expiresAt)]);
    if (!check.ok) throw new Error(check.error);
    const item: SignedItem = { value, expiresAt, check: check.value };
    return JSON.stringify(item);
  }

  async function open(key: string, stored: string | null): Promise<SignedItem | null> {
    if (stored === null) return null;
    const item = parseItem(stored);
    if (item) {
      const { value, expiresAt, check } = item;
      const texts = [SIGNED_ITEM_LABEL, key, value, String(expiresAt)];
      const verified = await tamperCheck.verify(texts, check);
      if (!verified.ok) throw new Error(verified.error);
      if (verified.value) return expiresAt === null || expiresAt > Date.now() ? item : null;
    }
    console.error(`An item failed its tamper check: ${key.split(',')[0]}`);
    return null;
  }

  return {
    create: async (key, value, expiresAt) =>
      items.create(key, await sign(key, value, expiresAt?.getTime() ?? null), expiresAt),
    read: async (key) => (await open(key, await items.read(key)))?.value ?? null,
    replace: async (key, oldValue, newValue) => {
      const stored = await items.read(key);
      const item = await open(key, stored);
      if (stored === null || item?.value !== oldValue) return false;
      return items.replace(key, stored, await sign(key, newValue, item.expiresAt));
    },
    take: async (key) => (await open(key, await items.take(key)))?.value ?? null
  };
}

function parseItem(stored: string): SignedItem | null {
  try {
    const { value, expiresAt, check } = JSON.parse(stored) as Partial<SignedItem>;
    if (typeof value !== 'string' || typeof check !== 'string') return null;
    if (expiresAt !== null && typeof expiresAt !== 'number') return null;
    return { value, expiresAt, check };
  } catch {
    return null;
  }
}
