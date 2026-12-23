import type { RecordContext, VaultUser } from './types.ts';

export function pendingRecordKey({ appID, userID, recordID }: RecordContext): string {
  return JSON.stringify(['pending-record', appID, userID, recordID]);
}

export function recordKey({ appID, userID, recordID }: RecordContext): string {
  return JSON.stringify(['record', appID, userID, recordID]);
}

export function userShareKey({ appID, userID, recordID }: RecordContext): string {
  return JSON.stringify(['user-share', appID, userID, recordID]);
}

export function passkeysKey({ appID, userID }: VaultUser): string {
  return JSON.stringify(['passkeys', appID, userID]);
}

export function challengeKey({ appID, userID }: VaultUser, challenge: string): string {
  return JSON.stringify(['challenge', appID, userID, challenge]);
}
