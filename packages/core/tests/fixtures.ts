import { createLocalKeyWrapper } from '../src';

export { SAMPLE_API_KEY } from '@fiducy/testing';

export const SAMPLE_APP_ID = 'app_chatforge';
export const OTHER_APP_ID = 'app_promptdesk';

export function createTestKeyWrapper(seed = 7) {
  return createLocalKeyWrapper(new Uint8Array(32).fill(seed));
}
