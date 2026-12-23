import type { RecordContext, VaultUser } from './types.ts';

// Where each item lives. The app and user are part of every key, so asking for another user's
// item finds nothing. JSON keeps ("a", "bc") and ("ab", "c") apart.
export function pendingRecordKey({ appId, userId, recordId }: RecordContext): string {
  return JSON.stringify(['pending-record', appId, userId, recordId]);
}

export function recordKey({ appId, userId, recordId }: RecordContext): string {
  return JSON.stringify(['record', appId, userId, recordId]);
}

export function userShareKey({ appId, userId, recordId }: RecordContext): string {
  return JSON.stringify(['user-share', appId, userId, recordId]);
}

export function passkeysKey({ appId, userId }: VaultUser): string {
  return JSON.stringify(['passkeys', appId, userId]);
}

export function challengeKey({ appId, userId }: VaultUser, challenge: string): string {
  return JSON.stringify(['challenge', appId, userId, challenge]);
}
