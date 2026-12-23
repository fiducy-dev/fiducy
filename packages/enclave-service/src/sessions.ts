import { encodeBase64URL, generateRandomBytes } from '@fiducy/enclave-channel';
import type { ItemStore } from '@fiducy/fiducy-share';

import type { StoredSession } from './types.ts';

const SESSION_ID_LENGTH = 32;
const SESSION_MILLISECONDS = 15 * 60 * 1000;

export async function createSession(items: ItemStore, session: StoredSession): Promise<string> {
  const sessionID = encodeBase64URL(generateRandomBytes(SESSION_ID_LENGTH));
  await writeSession(items, sessionID, session);
  return sessionID;
}

export async function readSession(
  items: ItemStore,
  sessionID: string
): Promise<StoredSession | null> {
  return parseSession(await items.read(sessionKey(sessionID)));
}

export async function endSession(items: ItemStore, sessionID: string): Promise<boolean> {
  return (await items.take(sessionKey(sessionID))) !== null;
}

export async function fixSessionRecord(
  items: ItemStore,
  sessionID: string,
  recordID: string
): Promise<boolean> {
  const current = parseSession(await items.take(sessionKey(sessionID)));
  if (current?.recordID !== null) return false;
  await writeSession(items, sessionID, { ...current, recordID });
  return true;
}

async function writeSession(items: ItemStore, sessionID: string, session: StoredSession) {
  const expiresAt = new Date(Date.now() + SESSION_MILLISECONDS);
  await items.create(sessionKey(sessionID), JSON.stringify(session), expiresAt);
}

function parseSession(stored: string | null): StoredSession | null {
  return stored ? (JSON.parse(stored) as StoredSession) : null;
}

function sessionKey(sessionID: string): string {
  return JSON.stringify(['session', sessionID]);
}
