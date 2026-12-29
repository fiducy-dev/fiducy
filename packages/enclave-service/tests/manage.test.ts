import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { VAULT_ROUTES } from '@fiducy/enclave-channel';

import { readCode, startTestService } from './testService.ts';

let service: Awaited<ReturnType<typeof startTestService>>;

beforeEach(async () => {
  service = await startTestService();
});
afterEach(async () => {
  await service.stop();
});

async function startManaging(recordID: string) {
  const { sessionID } = await service.startSession(recordID);
  async function post(route: string, input: object) {
    const response = await fetch(`${service.connection.gatewayURL}${route}`, {
      method: 'POST',
      headers: { 'x-fiducy-session-id': sessionID },
      body: JSON.stringify(input)
    });
    return (await response.json()).data;
  }
  const proof = { kind: 'secret', proof: 'code' };
  const unlocked = await post(VAULT_ROUTES.unlock, { recordID: null, proof });
  const { manageToken } = unlocked.value;
  return (route: string, input = {}) => post(route, { manageToken, ...input });
}

describe('managing keys and ways to unlock', () => {
  it('lists and removes ways to unlock, but only right after an unlock', async () => {
    const { recordID } = await service.connect();
    const manage = await startManaging(recordID);
    const { listMethods, removeMethod } = VAULT_ROUTES;
    const refused = { ok: false, error: 'unknown_manage_token' };
    expect(await manage(listMethods, { manageToken: 'wrong' })).toEqual(refused);
    const listed = await manage(listMethods);
    const names = listed.value.map(({ kind }: { kind: string }) => kind);
    expect(names).toEqual(['device', 'recovery_code']);
    const [device, code] = listed.value;
    expect(Object.keys(device).sort()).toEqual(['addedAt', 'expiresAt', 'id', 'kind']);
    const stolen = { methodID: device.id, manageToken: 'wrong' };
    expect(await manage(removeMethod, stolen)).toEqual(refused);
    expect((await manage(removeMethod, { methodID: device.id })).ok).toBe(true);
    expect(await manage(removeMethod, { methodID: code.id })).toEqual({
      ok: false,
      error: 'last_method'
    });
    expect((await manage(listMethods)).value).toHaveLength(1);
  });

  it('deletes only the record of the session, and it stops at once', async () => {
    const [key, other] = [await service.connect(), await service.connect()];
    const manage = await startManaging(key.recordID);
    const { deleteRecord: route } = VAULT_ROUTES;
    const wrong = { manageToken: 'wrong', recordID: other.recordID };
    expect((await manage(route, wrong)).error).toBe('unknown_manage_token');
    expect((await service.call(key)).app.status).toBe(200);
    expect(await manage(route, { recordID: other.recordID })).toEqual({ ok: true, value: null });
    expect(readCode((await service.call(key)).app)).toBe('no-record');
    expect((await service.call(other)).app.status).toBe(200);
    expect(await manage(route)).toEqual({ ok: false, error: 'no_record' });
  });
});
