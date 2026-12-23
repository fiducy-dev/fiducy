import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';

import { verifyGatewayWithRoot } from '../../core/src/attestation/gateway.ts';
import { TEST_ROOT_FINGERPRINT } from '../../core/tests/attestation/buildDocument.ts';
import { acceptHandle, createEnclaveKeySource, createProviderFetch } from '../src';
import { exportAppPublicKey, generateShareSecret, loadAppKeyring } from '../src';
import { sendAppHalfWithoutPrompt } from '../src';
import type { AppKeyring } from '../src';
import { sealAppHalf } from '../src/appHalf.ts';
import { decodeAppHalfContent, encodeAppHalfContent } from '../src/appHalfContent.ts';
import { createKeyPairFromSeed, openAppHalf } from '../src/enclave.ts';
import { encodeFields, encodeText } from '../src/encoding.ts';
import {
  TEST_PCR0,
  TEST_PCR16,
  createRequestId,
  randomBytes,
  startTestEnclave
} from './testEnclave.ts';

const API_KEY = 'sk-proj-a81fQ7mXv2Lr9Tn4Wd6Hc3Bk8Pz1Ys5Ue0Ji7Ga2Rf9c2e';
const PROMPT = JSON.stringify({ model: 'gpt-5', messages: [{ role: 'user', content: 'Hi' }] });
const user = { appId: 'app_1', userId: 'user_1' };

let enclave: Awaited<ReturnType<typeof startTestEnclave>>;
let keyring: AppKeyring;

beforeEach(async () => {
  enclave = await startTestEnclave();
  keyring = await loadAppKeyring(generateShareSecret());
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

function createInput(storedShare: string, requestId: string, enclaveKeys = readEnclaveKeys()) {
  const rules = { allowedModels: ['gpt-5'], maximumOutputTokens: 500 };
  const appSecret = 'app-secret-sent-to-fiducy';
  const gatewayURL = enclave.url;
  return { gatewayURL, appSecret, keyring, enclaveKeys, storedShare, user, requestId, rules };
}

function createFetch(storedShare: string, requestId: string, enclaveKeys = readEnclaveKeys()) {
  return createProviderFetch(createInput(storedShare, requestId, enclaveKeys));
}

function sendPrompt(providerFetch: ReturnType<typeof createProviderFetch>) {
  return providerFetch(`${enclave.url}/openai/v1/chat/completions`, {
    method: 'POST',
    headers: { authorization: 'Bearer app-secret-sent-to-fiducy', 'x-beta': 'tools' },
    body: PROMPT
  });
}

async function captureOneRequest(storedShare: string, requestId = createRequestId()) {
  // No page half yet, so the enclave turns this down without using up the request ID.
  await sendPrompt(createFetch(storedShare, requestId));
  const captured = enclave.receivedRequests.at(-1);
  if (!captured) throw new Error('Nothing was captured');
  return captured;
}

function resend(headers: Record<string, string>, body: Uint8Array<ArrayBuffer>) {
  return fetch(`${enclave.url}/app-half`, { method: 'POST', headers, body });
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
    expect((await resend(captured.headers, captured.body)).status).toBe(409);
    expect(enclave.apiKeysUsed).toHaveLength(1);
  });

  it('is refused under another request ID, or with any byte changed', async () => {
    const { storedShare, ticket } = await connectKey();
    const captured = await captureOneRequest(storedShare);
    const otherId = createRequestId();
    enclave.sendUserHalf(ticket, otherId);
    const moved = await resend(
      { ...captured.headers, 'x-fiducy-request-id': otherId },
      captured.body
    );
    expect(await moved.json()).toEqual({ message: 'wrong_key_or_tampered' });

    const requestId = createRequestId();
    const { headers, body } = await captureOneRequest(storedShare, requestId);
    const tampered = body.slice();
    tampered[tampered.length - 1] = (tampered.at(-1) ?? 0) ^ 1;
    enclave.sendUserHalf(ticket, requestId);
    expect(await (await resend(headers, tampered)).json()).toEqual({
      message: 'wrong_key_or_tampered'
    });
    expect(enclave.apiKeysUsed).toEqual([]);
  });
});

describe('what the enclave receives', () => {
  it('has the prompt, rules and provider headers, all hidden on the way', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    enclave.sendUserHalf(ticket, requestId);
    await sendPrompt(createFetch(storedShare, requestId));

    const opened = enclave.appHalvesOpened[0];
    expect(opened?.rules).toEqual({ allowedModels: ['gpt-5'], maximumOutputTokens: 500 });
    expect(opened?.call?.method).toBe('POST');
    expect(opened?.call?.target).toBe('/openai/v1/chat/completions');
    expect(new TextDecoder().decode(opened?.call?.body)).toBe(PROMPT);
    expect(opened?.call?.headers).toContainEqual(['x-beta', 'tools']);
    expect(JSON.stringify(opened?.call?.headers)).not.toContain('app-secret');

    const sent = enclave.receivedRequests[0];
    if (!sent || !opened) throw new Error('Nothing was sent');
    const sentBody = Buffer.from(sent.body);
    expect(sentBody.includes('gpt-5')).toBe(false);
    expect(sentBody.includes(opened.appShare)).toBe(false);
    expect(sent.headers['x-beta']).toBeUndefined();
    expect(sent.headers.authorization).toBe('Bearer app-secret-sent-to-fiducy');
  });

  it('has only the app share and rules when the page writes the prompt', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    const body = new TextEncoder().encode(PROMPT);
    const pageCall = { method: 'POST', target: '/openai/v1/responses', headers: [], body };
    enclave.sendUserHalf(ticket, requestId, pageCall);
    const response = await sendAppHalfWithoutPrompt(createInput(storedShare, requestId));

    expect(await response.json()).toEqual({ message: 'The page has the answer' });
    expect(enclave.appHalvesOpened[0]?.call).toBeNull();
    expect(enclave.appHalvesOpened[0]?.rules.maximumOutputTokens).toBe(500);
    expect(enclave.apiKeysUsed).toEqual([API_KEY]);
  });

  it('is refused when it was made for another user, record or enclave key', async () => {
    const context = { ...user, recordId: 'record_1' };
    const content = { appShare: randomBytes(32), rules: {}, call: null };
    const keyPair = await createKeyPairFromSeed(randomBytes(32));
    const appHalf = await sealAppHalf(keyPair, content, context, 'request');
    expect(await openAppHalf(keyPair, appHalf, context, 'request')).toEqual({
      ok: true,
      value: content
    });
    for (const other of [{ appId: 'app_2' }, { userId: 'user_2' }, { recordId: 'record_2' }]) {
      const opened = await openAppHalf(keyPair, appHalf, { ...context, ...other }, 'request');
      expect(opened).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
    }
    const otherKeyPair = await createKeyPairFromSeed(randomBytes(32));
    expect(await openAppHalf(otherKeyPair, appHalf, context, 'request')).toEqual({
      ok: false,
      error: 'unknown_key'
    });
  });

  it('is refused when a hacked app server seals nonsense', () => {
    const share = randomBytes(32);
    const call = '{"method":"POST","target":"/v1","headers":[]}';
    const encode = (...parts: string[]) =>
      decodeAppHalfContent(encodeFields([share, ...parts.map(encodeText)]));
    expect(encode('{}', call, 'body')).not.toBeNull();
    expect(encode('{}')).not.toBeNull();
    for (const nonsense of [
      [],
      ['not json'],
      ['null'],
      ['{"maximumOutputTokens":-1}'],
      ['{"allowedModels":"gpt-5"}'],
      ['{"maxTokens":5}'],
      ['{}', call],
      ['{}', '{"method":"POST","target":"/v1","headers":[["a"]]}', 'body'],
      ['{}', '{"method":"POST","target":"//evil.com","headers":[]}', 'body'],
      ['{}', '{"method":"POST","target":"/\\\\evil.com","headers":[]}', 'body'],
      ['{}', '{"method":"POST","target":"https://evil.com","headers":[]}', 'body'],
      ['{}', call, 'body', 'extra']
    ]) {
      expect(encode(...nonsense)).toBeNull();
    }
    const misspelled = { maxTokens: 5 } as object;
    expect(() => encodeAppHalfContent({ appShare: share, rules: misspelled, call: null })).toThrow(
      'rules'
    );
  });
});

describe('the fetch given to a provider SDK', () => {
  it('covers one call only', async () => {
    const { storedShare, ticket } = await connectKey();
    const requestId = createRequestId();
    enclave.sendUserHalf(ticket, requestId);
    const providerFetch = createFetch(storedShare, requestId);
    await sendPrompt(providerFetch);
    await expect(sendPrompt(providerFetch)).rejects.toThrow('one call');
  });

  it('tells provider SDKs not to retry, so the real error is not hidden', async () => {
    const { storedShare } = await connectKey();
    const refused = await sendPrompt(createFetch(storedShare, createRequestId()));
    expect(refused.status).toBe(408);
    expect(refused.headers.get('x-should-retry')).toBe('false');
    expect(await refused.json()).toEqual({ message: 'no-user-half' });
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
    enclave.redirectCalls(`http://localhost:${otherServer.port}/`);
    await expect(sendPrompt(createFetch(storedShare, createRequestId()))).rejects.toThrow();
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

  it('checks the enclave again after an hour', async () => {
    const enclaveKeys = readEnclaveKeys();
    const before = await enclaveKeys.read();
    try {
      setSystemTime(Date.now() + 59 * 60 * 1000);
      expect(await enclaveKeys.read()).toBe(before);
      setSystemTime(Date.now() + 2 * 60 * 1000);
      expect(await enclaveKeys.read()).not.toBe(before);
    } finally {
      setSystemTime();
    }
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
