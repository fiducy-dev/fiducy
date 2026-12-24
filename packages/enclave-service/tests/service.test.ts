import { afterEach, beforeEach, describe, expect } from 'bun:test';
import { it, setSystemTime } from 'bun:test';

import { createProviderFetch, sendAppHalfWithoutPrompt } from '@fiducy/app-share';
import { connectKey, createRequestID, encodeBase64URL } from '@fiducy/enclave-channel';
import { VAULT_ROUTES, requestTicket } from '@fiducy/enclave-channel';
import { deleteRecord } from '@fiducy/fiducy-share';

import { API_KEY, APP_SECRET, OTHER_APP_SECRET, USER, createPrompt } from './testService.ts';
import { readCode, startTestService } from './testService.ts';

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

let service: Awaited<ReturnType<typeof startTestService>>;

beforeEach(async () => {
  service = await startTestService();
});
afterEach(async () => {
  setSystemTime();
  await service.stop();
});

function deleteTicket(ticketID: string, appSecret: string) {
  return fetch(`${service.connection.gatewayURL}/tickets/${ticketID}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${appSecret}` }
  });
}

function expectBothRefused(answers: { user: Response; app: Response }, code: string) {
  expect([readCode(answers.user), readCode(answers.app)]).toEqual([code, code]);
}

describe('a call', () => {
  it('streams the answer to the server that sent the prompt', async () => {
    const key = await service.connect();
    const body = { model: 'gpt-5', stream: true, messages: [] };
    const { user, app } = await service.call(key, { body });
    expect(app.headers.get('content-type')).toContain('text/event-stream');
    expect(await app.text()).toContain('Here is');
    expect(user.status).toBe(200);
    expect(await user.text()).not.toContain('Here is');
    expect(service.provider.recordedRequests[0]?.headers.get('authorization')).toBe(
      `Bearer ${API_KEY}`
    );
  });

  it('answers the page when the page sent the prompt', async () => {
    const { user, app } = await service.call(await service.connect(), { promptFrom: 'page' });
    expect((await user.json()).choices[0].message.content).toBe('Hello');
    expect(await app.text()).not.toContain('Hello');
  });

  it('counts the tokens for the right key', async () => {
    const key = await service.connect();
    const { app } = await service.call(key);
    await app.text();
    const { recordID } = key;
    const usage = { inputTokens: 9, outputTokens: 3 };
    expect(service.usage).toEqual([{ ...USER, recordID, provider: 'openai', usage }]);
  });

  it('works whichever half arrives first', async () => {
    const { ticket, storedShare } = await service.connect();
    for (const isUserFirst of [true, false]) {
      const requestID = createRequestID();
      const sendUser = () => service.sendUserHalf({ ticket, requestID, call: null });
      const { target, ...prompt } = createPrompt();
      const providerFetch = createProviderFetch(service.createAppInput(storedShare, requestID));
      const sendApp = () => providerFetch(`${service.connection.gatewayURL}${target}`, prompt);
      const first = isUserFirst ? sendUser() : sendApp();
      await Bun.sleep(50);
      const answers = await Promise.all([first, isUserFirst ? sendApp() : sendUser()]);
      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    }
  });

  it('waits for a provider that answers later than the other half may', async () => {
    const matchMilliseconds = 300;
    const slowService = await startTestService(matchMilliseconds);
    const { connection, provider } = slowService;
    const { ticket, storedShare } = await slowService.connect();
    provider.server.reload({
      fetch: async () => {
        await Bun.sleep(matchMilliseconds * 1.5);
        return Response.json({ slow: true });
      }
    });
    const codes = [];
    for (const isUserFirst of [true, false]) {
      const requestID = createRequestID();
      const sendUser = () => slowService.sendUserHalf({ ticket, requestID, call: null });
      const { target, ...prompt } = createPrompt();
      const providerFetch = createProviderFetch(slowService.createAppInput(storedShare, requestID));
      const sendApp = () => providerFetch(`${connection.gatewayURL}${target}`, prompt);
      const first = isUserFirst ? sendUser() : sendApp();
      await Bun.sleep(50);
      const answers = await Promise.all([first, isUserFirst ? sendApp() : sendUser()]);
      codes.push(answers.map((answer) => readCode(answer) ?? answer.status));
    }
    await slowService.stop();
    expect(codes).toEqual([
      [200, 200],
      [200, 200]
    ]);
  });

  it('keeps calls that run at the same time apart', async () => {
    const [first, second] = [await service.connect(), await service.connect('gemini')];
    const target = '/gemini/v1beta/models/gemini-3:generateContent';
    const answers = await Promise.all([
      service.call(first),
      service.call(second, { target }),
      service.call(first)
    ]);
    const texts = await Promise.all(answers.map(({ app }) => app.text()));
    expect(texts.map((text) => text.includes('candidates'))).toEqual([false, true, false]);
  });

  it('keeps every secret and the prompt sealed on the way', async () => {
    const key = await service.connect();
    await service.call(key);
    await service.call(key, { promptFrom: 'page' });
    const traffic = service.receivedMessages.join('');
    expect(service.receivedMessages.length).toBe(6);
    for (const secret of [API_KEY, 'Private question', key.ticket]) {
      expect(traffic).not.toContain(secret);
    }
    expect(traffic).not.toContain(Buffer.from(key.userShare).toString('latin1'));
    expect(traffic).not.toContain(encodeBase64URL(key.userShare));
  });

  it('recovers when the enclave restarts with a new key', async () => {
    const key = await service.connect();
    await service.restart();
    const { user, app } = await service.call(key);
    expect([user.status, app.status]).toEqual([200, 200]);
  });
});

describe('a call that must fail', () => {
  it('drops a lone half and answers it', async () => {
    const { ticket, storedShare } = await service.connect();
    const [requestID, otherID] = [createRequestID(), createRequestID()];
    const user = await service.sendUserHalf({ ticket, requestID, call: null });
    const app = await sendAppHalfWithoutPrompt(service.createAppInput(storedShare, otherID));
    expectBothRefused({ user, app }, 'half-missing');
    expect(service.provider.recordedRequests).toEqual([]);
  });

  it('makes no call when the first sender has left', async () => {
    const { ticket, storedShare } = await service.connect();
    const requestID = createRequestID();
    const leaving = new AbortController();
    const appInput = service.createAppInput(storedShare, requestID);
    const { target, ...prompt } = createPrompt();
    const left = createProviderFetch(appInput)(`${service.connection.gatewayURL}${target}`, {
      ...prompt,
      signal: leaving.signal
    }).catch(() => null);
    await Bun.sleep(50);
    leaving.abort();
    await left;
    await Bun.sleep(50);
    const user = await service.sendUserHalf({ ticket, requestID, call: null });
    expect(readCode(user)).toBe('half-missing');
    expect(service.provider.recordedRequests).toEqual([]);
  });

  it('refuses a request ID that was used, even after a restart of the matcher', async () => {
    const key = await service.connect();
    const requestID = createRequestID();
    await service.call(key, { requestID });
    expectBothRefused(await service.call(key, { requestID }), 'request-id-used');
    await service.restart();
    expectBothRefused(await service.call(key, { requestID }), 'request-id-used');
    expect(service.provider.recordedRequests.length).toBe(1);
  });

  it('refuses a page that is not on the list of the app', async () => {
    const key = await service.connect();
    const otherSites = ['https://evil.example', 'https://app.example.evil.example', 'null', null];
    for (const pageOrigin of otherSites) {
      expectBothRefused(await service.call(key, { pageOrigin }), 'origin-not-allowed');
    }
    expect(service.provider.recordedRequests).toEqual([]);
    expect((await service.call(key)).app.status).toBe(200);
  });

  it('refuses a page as soon as the owner takes it off the list', async () => {
    const key = await service.connect();
    expect((await service.call(key)).app.status).toBe(200);
    service.allowedOrigins.length = 0;
    expectBothRefused(await service.call(key), 'origin-not-allowed');
  });

  it('refuses a ticket after seven days', async () => {
    const key = await service.connect();
    setSystemTime(Date.now() + 7 * DAY_MILLISECONDS - 60_000);
    expect((await service.call(key)).app.status).toBe(200);
    setSystemTime(Date.now() + 120_000);
    expectBothRefused(await service.call(key), 'ticket-expired');
    setSystemTime(Date.now() + 30 * DAY_MILLISECONDS);
    expectBothRefused(await service.call(key), 'ticket-expired');
  });

  it('refuses a ticket that was changed', async () => {
    const key = await service.connect();
    const ticket = `${key.ticket.slice(0, -6)}AAAAAA`;
    expectBothRefused(await service.call({ ...key, ticket }), 'ticket-invalid');
  });

  it('refuses a revoked ticket at once, and only its own app can revoke it', async () => {
    const key = await service.connect();
    expect(readCode(await deleteTicket(key.ticketID, 'wrong'))).toBe('app-not-recognized');
    await deleteTicket(key.ticketID, OTHER_APP_SECRET);
    expect((await service.call(key)).app.status).toBe(200);
    await deleteTicket(key.ticketID, APP_SECRET);
    expectBothRefused(await service.call(key), 'ticket-revoked');
  });

  it('refuses a deleted key at once', async () => {
    const key = await service.connect();
    await deleteRecord(service.vault, { ...USER, recordID: key.recordID });
    expectBothRefused(await service.call(key), 'no-record');
  });

  it('refuses halves for two different keys', async () => {
    const [first, second] = [await service.connect(), await service.connect()];
    const mixed = { ticket: first.ticket, storedShare: second.storedShare };
    expectBothRefused(await service.call(mixed), 'halves-mismatch');
  });

  it('refuses a half sent by another app', async () => {
    const { ticket, storedShare } = await service.connect();
    const requestID = createRequestID();
    const appInput = service.createAppInput(storedShare, requestID);
    const [user, app] = await Promise.all([
      service.sendUserHalf({ ticket, requestID, call: null }),
      sendAppHalfWithoutPrompt({ ...appInput, appSecret: OTHER_APP_SECRET })
    ]);
    expectBothRefused({ user, app }, 'halves-mismatch');
  });

  it('needs the prompt from exactly one half', async () => {
    const { ticket, storedShare } = await service.connect();
    const prompt = createPrompt();
    for (const isInBoth of [true, false]) {
      const requestID = createRequestID();
      const appInput = service.createAppInput(storedShare, requestID);
      const { gatewayURL } = service.connection;
      const [user, app] = await Promise.all([
        service.sendUserHalf({ ticket, requestID, call: isInBoth ? prompt : null }),
        isInBoth
          ? createProviderFetch(appInput)(`${gatewayURL}${prompt.target}`, prompt)
          : sendAppHalfWithoutPrompt(appInput)
      ]);
      expectBothRefused({ user, app }, 'send-one-prompt');
    }
  });

  it('only calls the provider stored with the key', async () => {
    const key = await service.connect();
    const target = '/gemini/v1beta/models/gemini-3:generateContent';
    expectBothRefused(await service.call(key, { target }), 'provider-mismatch');
    expect(service.provider.recordedRequests).toEqual([]);
  });

  it('tells both sides about a provider error without the API key', async () => {
    const { user, app } = await service.call(await service.connect(), {
      target: '/openai/v1/invalid-key'
    });
    expect(app.status).toBe(401);
    expect(await app.text()).not.toContain('sk-proj');
    expect(readCode(user)).toBe('provider-error');
  });

  it('never follows a provider to another address', async () => {
    const key = await service.connect();
    const visits: string[] = [];
    const other = Bun.serve({
      port: 0,
      fetch: (request) => {
        visits.push(request.url);
        return new Response('taken');
      }
    });
    service.provider.server.reload({
      fetch: () => Response.redirect(`http://localhost:${other.port}`, 307)
    });
    expectBothRefused(await service.call(key), 'provider-unreachable');
    expect(visits).toEqual([]);
    await other.stop(true);
  });

  it('tells both sides when the provider cannot be reached', async () => {
    const key = await service.connect();
    await service.provider.server.stop(true);
    expectBothRefused(await service.call(key), 'provider-unreachable');
  });
});

describe('the rules of the app', () => {
  const rules = { allowedModels: ['gpt-5'], maximumOutputTokens: 500 };

  it('refuses other models, also when the page builds the prompt', async () => {
    const key = await service.connect();
    for (const body of [{ model: 'gpt-6' }, { model: 'gpt-5', models: ['gpt-6'] }, {}]) {
      const answers = await service.call(key, { rules, body, promptFrom: 'page' });
      expectBothRefused(answers, 'model-not-allowed');
    }
  });

  it('lowers the token limit', async () => {
    const body = { model: 'gpt-5', max_completion_tokens: 90_000 };
    await service.call(await service.connect(), { rules, body });
    const sent = JSON.parse(service.provider.recordedRequests[0]?.body ?? '');
    expect(sent.max_completion_tokens).toBe(500);
  });

  it('adds no token limit when only models are limited', async () => {
    const body = { model: 'gpt-5', messages: [] };
    await service.call(await service.connect(), { rules: { allowedModels: ['gpt-5'] }, body });
    expect(JSON.parse(service.provider.recordedRequests[0]?.body ?? '')).toEqual(body);
  });

  it('refuses endpoints the rules cannot be applied to', async () => {
    const answers = await service.call(await service.connect(), {
      rules,
      target: '/openai/v1/images/generations'
    });
    expectBothRefused(answers, 'endpoint-not-allowed');
  });
});

describe('connecting and unlocking', () => {
  it('uses a session for one key and one ticket', async () => {
    const { session, recordID, userShare } = await service.connect();
    const { connection } = service;
    const again = await connectKey(connection, session, 'openai', API_KEY);
    expect(again).toEqual({ ok: false, error: 'session-not-found' });
    const ticket = await requestTicket(connection, session, recordID, userShare);
    expect(ticket).toEqual({ ok: false, error: 'session-not-found' });
  });

  it('gives a new ticket for an unlock session of the same record only', async () => {
    const { storedShare, recordID, userShare } = await service.connect();
    const session = await service.startSession(recordID);
    const { connection } = service;
    const wrong = await requestTicket(connection, session, 'other', userShare.slice());
    expect(wrong).toEqual({ ok: false, error: 'session-not-found' });
    const issued = await requestTicket(connection, session, recordID, userShare.slice());
    if (!issued.ok) throw new Error(issued.error);
    const { app } = await service.call({ ticket: issued.value.ticket, storedShare });
    expect(app.status).toBe(200);
  });

  it('refuses a session for another user', async () => {
    const session = { ...(await service.startSession()), userID: 'user_2' };
    const connected = await connectKey(service.connection, session, 'openai', API_KEY);
    expect(connected).toEqual({ ok: false, error: 'malformed' });
  });

  it('refuses an expired session and an unknown provider', async () => {
    const session = await service.startSession();
    const unknown = await connectKey(service.connection, session, 'constructor', API_KEY);
    expect(unknown).toEqual({ ok: false, error: 'unknown-provider' });
    setSystemTime(Date.now() + 16 * 60 * 1000);
    const expired = await connectKey(service.connection, session, 'openai', API_KEY);
    expect(expired).toEqual({ ok: false, error: 'session-not-found' });
  });
});

describe('the routes of the window', () => {
  function post(route: string, sessionID: string, input: object) {
    return fetch(`${service.connection.gatewayURL}${route}`, {
      method: 'POST',
      headers: { 'x-fiducy-session-id': sessionID },
      body: JSON.stringify(input)
    });
  }

  it('starts a session only for a known app and a page on its list', async () => {
    const { userID } = USER;
    const answers = await Promise.all([
      service.requestSession({ userID }),
      service.requestSession({ userID }, 'wrong'),
      service.requestSession({ userID, pageOrigin: 'https://evil.example' }),
      service.requestSession({ userID: '' })
    ]);
    const codes = [null, 'app-not-recognized', 'origin-not-allowed', 'malformed'];
    expect(answers.map(readCode)).toEqual(codes);
  });

  it('answers nothing without a session', async () => {
    for (const route of ['/session', ...Object.values(VAULT_ROUTES)]) {
      expect(readCode(await post(route, 'wrong', {}))).toBe('session-not-found');
    }
  });

  it('gives a session no other record than its own', async () => {
    const [first, second] = [await service.connect(), await service.connect()];
    const { sessionID } = await service.startSession(first.recordID);
    const proof = { kind: 'secret', proof: 'code' };
    const other = await post(VAULT_ROUTES.unlock, sessionID, { recordID: second.recordID, proof });
    expect(readCode(other)).toBe('malformed');
    const own = await post(VAULT_ROUTES.unlock, sessionID, { recordID: first.recordID, proof });
    expect((await own.json()).data.ok).toBe(true);
  });

  it('refuses input with the wrong shape', async () => {
    const { sessionID } = await service.startSession((await service.connect()).recordID);
    const inputs: Array<[string, object]> = [
      [VAULT_ROUTES.unlock, { recordID: null, proof: { kind: 'secret', proof: 5 } }],
      [VAULT_ROUTES.unlock, { recordID: null, proof: { kind: 'passkey', assertion: {} } }],
      [VAULT_ROUTES.finish, { wrappedUserShare: 'a', firstMethods: [{ kind: 'other' }] }],
      [VAULT_ROUTES.methods, { manageToken: 'a', newMethod: { kind: 'device' } }]
    ];
    for (const [route, input] of inputs) {
      expect(readCode(await post(route, sessionID, input))).toBe('malformed');
    }
  });
});
