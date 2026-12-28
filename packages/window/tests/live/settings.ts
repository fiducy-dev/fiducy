import type { AppUser } from '@fiducy/app-share';

export interface LiveSettings {
  gatewayURL: string;
  gatewayToken: string;
  appSecret: string;
  enclavePCR0: string;
  enclavePCR16: string;
  testRoot: string;
  keyID: string;
  recordsTable: string;
  vaultTable: string;
}

export const WINDOW_PORT = 4810;
export const PAGE_PORT = 4811;
export const PAGE_ORIGIN = `http://localhost:${PAGE_PORT}`;
export const WINDOW_ORIGIN = `http://localhost:${WINDOW_PORT}`;
export const USER: AppUser = { appID: 'app_live', userID: 'user_live' };
export const API_KEY = 'sk-live-test-not-a-real-key-7Hq2Xv9Lr4Tn8Wd3';

export async function readSettings(): Promise<LiveSettings> {
  const path = process.env.FIDUCY_LIVE_TEST_STATE;
  if (!path) throw new Error('Set FIDUCY_LIVE_TEST_STATE to the state file of live.sh');
  return { testRoot: '', keyID: '', ...(await Bun.file(path).json()) };
}
