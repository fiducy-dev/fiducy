import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import { verifyGatewayWithRoot } from '../../core/src/attestation/gateway.ts';
import { TEST_ROOT_FINGERPRINT } from '../../core/tests/attestation/buildDocument.ts';
import { acceptHandle, createEnclaveKeySource, createProviderFetch } from '../src';
import { exportAppPublicKey, generateAppSecret, loadAppKeyring } from '../src';
import type { AppKeyring } from '../src';
import { TEST_PCR0, TEST_PCR16, createRequestId, startTestEnclave } from './testEnclave.ts';

const API_KEY = 'sk-proj-a81fQ7mXv2Lr9Tn4Wd6Hc3Bk8Pz1Ys5Ue0Ji7Ga2Rf9c2e';
const PROMPT = JSON.stringify({ model: 'gpt-5', messages: [{ role: 'user', content: 'Hi' }] });
const user = { appId: 'app_1', userId: 'user_1' };

let enclave: Awaited<ReturnType<typeof startTestEnclave>>;
let keyring: AppKeyring;

beforeEach(async () => {
  enclave = await startTestEnclave();
  keyring = await loadAppKeyring(generateAppSecret());
});
afterEach(() => enclave.stop());

function readEnclaveKeys(enclavePCR0 = TEST_PCR0) {
  return createEnclaveKeySource({
    gatewayURL: enclave.url,
    enclavePCR0,
    enclavePCR16: TEST_PCR16,
    verifyAttestation: (input) => verifyGatewayWithRoot(input, TEST_ROOT_FINGERPRINT)
  });
}

async function connectKey(owner = user) {
  const added = await enclave.addKey(API_KEY, exportAppPublicKey(keyring), owner);
  const accepted = await acceptHandle(keyring, added.handle, owner);
  if (!accepted.ok) throw new Error(accepted.error);
  const { recordId, storedShare } = accepted.value;
  return { storedShare, ticket: enclave.createTicket({ ...owner, recordId }, added.userShare) };
}

function createFetch(
  storedShare: string,
  requestId: string,
  enclaveKeys = readEnclaveKeys(),
  owner = user
) {
  const gatewayURL = enclave.url;
  return createProviderFetch({
    gatewayURL,
    keyring,
    enclaveKeys,
    storedShare,
    user: owner,
    requestId
  });
}

function sendPrompt(providerFetch: ReturnType<typeof createProviderFetch>) {
  return providerFetch(`${enclave.url}/openai/v1/chat/completions`, {
    method: 'POST',
    body: PROMPT
  });
}

describe('one call', () => {
  it('reaches the provider with the real API key, whichever half arrives first', async () => {
    const { storedShare, ticket } = await connectKey();

    const pageFirst = createRequestId();
    enclave.sendUserHalf(ticket, pageFirst);
    const first = await sendPrompt(createFetch(storedShare, pageFirst));
    expect(await first.text()).toContain('from the provider');

    const serverFirst = createRequestId();
    const pending = sendPrompt(createFetch(storedShare, serverFirst));
    await Bun.sleep(50);
    enclave.sendUserHalf(ticket, serverFirst);
    expect((await pending).status).toBe(200);
    expect(enclave.apiKeysUsed).toEqual([API_KEY, API_KEY]);
  });

  it('is refused when the page never sends the ticket', async () => {
    const { storedShare } = await connectKey();
    const response = await sendPrompt(createFetch(storedShare, createRequestId()));
    expect(response.status).toBe(408);
    expect(enclave.apiKeysUsed).toEqual([]);
  });

  it("is refused with another user's ticket", async () => {
    const { storedShare } = await connectKey();
    const other = await connectKey({ ...user, userId: 'user_2' });
    const requestId = createRequestId();
    enclave.sendUserHalf(other.ticket, requestId);
    const response = await sendPrompt(createFetch(storedShare, requestId));
    expect(await response.json()).toEqual({ message: 'wrong_key_or_tampered' });
    expect(enclave.apiKeysUsed).toEqual([]);
  });

  it('is refused when the same request is sent twice', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    enclave.sendUserHalf(ticket, requestId);
    await sendPrompt(createFetch(storedShare, requestId));

    const captured = enclave.receivedRequests[0];
    if (!captured) throw new Error('Nothing was captured');
    const replay = await fetch(`${enclave.url}${captured.path}`, {
      method: 'POST',
      headers: captured.headers,
      body: captured.body
    });
    expect(replay.status).toBe(409);
    expect(enclave.apiKeysUsed).toHaveLength(1);
  });

  it('is refused when the request ID, path or prompt was changed', async () => {
    const { storedShare, ticket } = await connectKey();
    for (const change of [
      { requestId: createRequestId() },
      { path: '/openai/v1/files' },
      { body: PROMPT.replace('Hi', 'Ho') }
    ]) {
      // No page half yet, so the enclave turns this down without using up the request ID.
      const originalId = createRequestId();
      await sendPrompt(createFetch(storedShare, originalId));
      const captured = enclave.receivedRequests.at(-1);
      if (!captured) throw new Error('Nothing was captured');

      const { requestId, path, body } = { requestId: originalId, ...captured, ...change };
      enclave.sendUserHalf(ticket, requestId);
      const response = await fetch(`${enclave.url}${path}`, {
        method: 'POST',
        headers: { ...captured.headers, 'x-fiducy-request-id': requestId },
        body
      });
      expect(await response.json()).toEqual({ message: 'wrong_key_or_tampered' });
    }
    expect(enclave.apiKeysUsed).toEqual([]);
  });
});

describe('the fetch given to a provider SDK', () => {
  it('never sends the app share in the open', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    enclave.sendUserHalf(ticket, requestId);
    await sendPrompt(createFetch(storedShare, requestId));
    expect(JSON.stringify(enclave.receivedRequests)).not.toContain(storedShare);
    expect(JSON.stringify(enclave.receivedRequests)).not.toContain(ticket);
  });

  it('covers one call only', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    enclave.sendUserHalf(ticket, requestId);
    const providerFetch = createFetch(storedShare, requestId);
    await sendPrompt(providerFetch);
    await expect(sendPrompt(providerFetch)).rejects.toThrow('one call');
  });

  it('refuses other hosts and malformed request IDs', async () => {
    const { storedShare } = await connectKey();
    const elsewhere = createFetch(storedShare, createRequestId());
    await expect(elsewhere('https://example.com/v1')).rejects.toThrow('only goes to');
    expect(() => createFetch(storedShare, 'short')).toThrow('request ID');
  });

  it('does not follow a redirect to another server', async () => {
    let visits = 0;
    const otherServer = Bun.serve({
      port: 0,
      fetch: () => {
        visits += 1;
        return new Response('stolen');
      }
    });
    const { storedShare } = await connectKey();
    const target = `${enclave.url}/redirect?to=http://localhost:${otherServer.port}/`;
    const providerFetch = createFetch(storedShare, createRequestId());
    await expect(providerFetch(target, { method: 'POST', body: PROMPT })).rejects.toThrow();
    expect(visits).toBe(0);
    otherServer.stop(true);
  });
});

describe('checking the enclave', () => {
  it('sends nothing to an enclave running other code', async () => {
    const { storedShare } = await connectKey();
    const keys = readEnclaveKeys('cd'.repeat(48));
    await expect(sendPrompt(createFetch(storedShare, createRequestId(), keys))).rejects.toThrow();
    expect(enclave.receivedRequests).toEqual([]);
  });

  it('sends nothing when the key is not the attested one', async () => {
    const { storedShare } = await connectKey();
    await enclave.attestOtherKey();
    await expect(sendPrompt(createFetch(storedShare, createRequestId()))).rejects.toThrow(
      'does not match'
    );
    expect(enclave.receivedRequests).toEqual([]);
  });

  it('checks once for many calls, and carries on by itself after a restart', async () => {
    const { storedShare, ticket } = await connectKey();
    const enclaveKeys = readEnclaveKeys();
    const call = async () => {
      const requestId = createRequestId();
      enclave.sendUserHalf(ticket, requestId);
      return (await sendPrompt(createFetch(storedShare, requestId, enclaveKeys))).status;
    };
    const before = await enclaveKeys.read();
    expect(await Promise.all([call(), call(), call()])).toEqual([200, 200, 200]);
    expect(await enclaveKeys.read()).toBe(before);

    await enclave.restart();
    expect(await Promise.all([call(), call(), call()])).toEqual([200, 200, 200]);
    expect(await enclaveKeys.read()).not.toEqual(before);
  });

  it('tries again after a failed check instead of remembering the failure', async () => {
    let isDown = true;
    const enclaveKeys = createEnclaveKeySource({
      gatewayURL: enclave.url,
      fetch: async (url, init) => {
        if (isDown) throw new Error('connection refused');
        return fetch(url, init);
      }
    });
    expect((await enclaveKeys.read()).ok).toBe(false);
    isDown = false;
    expect((await enclaveKeys.read()).ok).toBe(true);
  });
});
