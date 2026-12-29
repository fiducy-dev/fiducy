import { describe, expect, it } from 'bun:test';

import { createHalfMatcher } from '../src/matcher.ts';
import type { AppHalf } from '../src/types.ts';

const MATCH_MILLISECONDS = 30;
const APP_HALF: AppHalf = { appID: 'app_1', sealed: new Uint8Array() };

function createUserHalf() {
  const userShare = new Uint8Array(32).fill(7);
  const names = { appID: 'app_1', userID: 'user_1', recordID: 'record_1', ticketID: 'ticket_1' };
  return {
    ok: true as const,
    value: { ticket: { ...names, expiresAt: 0, userShare }, call: null }
  };
}

describe('a call that takes longer than the wait for the other half', () => {
  it('still answers the half that came first and leaves its user share alone', async () => {
    const usedShares: number[] = [];
    const matcher = createHalfMatcher(async (_, { user }) => {
      await Bun.sleep(MATCH_MILLISECONDS * 3);
      if (user.ok) usedShares.push(user.value.ticket.userShare[0] ?? 0);
      return { user: new Response('user answer'), app: new Response('app answer') };
    }, MATCH_MILLISECONDS);
    const { signal } = new AbortController();
    const first = matcher.submit('request_1', 'user', createUserHalf(), signal);
    const second = matcher.submit('request_1', 'app', APP_HALF, signal);
    expect(await (await first).text()).toBe('user answer');
    expect(await (await second).text()).toBe('app answer');
    expect(usedShares).toEqual([7]);
  });
});
