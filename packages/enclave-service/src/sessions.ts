import { encodeBase64URL, encodeText, generateRandomBytes } from '@fiducy/enclave-channel';
import { hashBytes } from '@fiducy/enclave-channel';
import type { ItemStore } from '@fiducy/fiducy-share';

import type { NewSession, StoredSession } from './types.ts';

const TOKEN_LENGTH = 32;
const SESSION_MILLISECONDS = 15 * 60 * 1000;

export async function createSession(items: ItemStore, session: NewSession): Promise<string> {
  const sessionID = createToken();
  const expiresAt = Date.now() + SESSION_MILLISECONDS;
  await writeSession(items, sessionID, { ...session, expiresAt, finishTokenHash: null });
  return sessionID;
}

export async function readSession(
  items: ItemStore,
  sessionID: string
): Promise<StoredSession | null> {
  return parseSession(await items.read(sessionKey(sessionID)));
}

export async function takeSession(
  items: ItemStore,
  sessionID: string
): Promise<StoredSession | null> {
  return parseSession(await items.take(sessionKey(sessionID)));
}

export async function writeSession(
  items: ItemStore,
  sessionID: string,
  session: StoredSession
): Promise<void> {
  const expiresAt = new Date(session.expiresAt);
  await items.create(sessionKey(sessionID), JSON.stringify(session), expiresAt);
}

export function createToken(): string {
  return encodeBase64URL(generateRandomBytes(TOKEN_LENGTH));
}

export async function hashToken(token: string): Promise<string> {
  return encodeBase64URL(await hashBytes(encodeText(token)));
}

function parseSession(stored: string | null): StoredSession | null {
  return stored ? (JSON.parse(stored) as StoredSession) : null;
}

function sessionKey(sessionID: string): string {
  return JSON.stringify(['session', sessionID]);
}
