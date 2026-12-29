import { acceptHandle, createProviderFetch, exportAppPublicKey } from '@fiducy/app-share';
import { generateShareSecret, loadAppKeyring, sendAppHalfWithoutPrompt } from '@fiducy/app-share';
import type { CallRules } from '@fiducy/app-share';
import { connectKey, createEnclaveKeySource, createKeyPairFromSeed } from '@fiducy/enclave-channel';
import { createRequestID, encodeText } from '@fiducy/enclave-channel';
import { generateRandomBytes, hashEnclaveKeyForAttestation } from '@fiducy/enclave-channel';
import { requestTicket, sendUserHalf } from '@fiducy/enclave-channel';
import type { ConnectSession, ProviderCall } from '@fiducy/enclave-channel';
import { createLocalSecretSource, createLocalShareWrapper } from '@fiducy/fiducy-share';
import { createMemoryItemStore } from '@fiducy/fiducy-share';
import { finishRecord } from '@fiducy/fiducy-share';
import type { VaultDependencies } from '@fiducy/fiducy-share';
import { createProviderRegistry } from '@fiducy/providers';
import { startMockProvider } from '@fiducy/testing';

import { verifyGatewayWithRoot } from '../../core/src/attestation/gateway.ts';
import { TEST_PCR0, TEST_ROOT_FINGERPRINT } from '../../core/tests/attestation/buildDocument.ts';
import { buildDocument, buildPayload } from '../../core/tests/attestation/buildDocument.ts';
import { createAppKeyStore, createEnclaveService, createSignedItemStore } from '../src';
import { createTicketKeySource } from '../src';
import type { CallUsage } from '../src';

export const API_KEY = 'sk-proj-a81fQ7mXv2Lr9Tn4Wd6Hc3Bk8Pz1Ys5Ue0Ji7Ga2Rf9c2e';
export const APP_SECRET = 'app-secret-sent-to-fiducy';
export const OTHER_APP_SECRET = 'another-app-secret';
export const DASHBOARD_TOKEN = 'dashboard-token';
export const USER = { appID: 'app_1', userID: 'user_1' };
const PAGE_ORIGIN = 'https://app.example';
const TEST_PCR16 = '11'.repeat(48);
const APPS: Record<string, string> = { [APP_SECRET]: 'app_1', [OTHER_APP_SECRET]: 'app_2' };

interface CallOptions {
  requestID?: string;
  rules?: CallRules;
  body?: object;
  target?: string;
  promptFrom?: 'app' | 'page';
}

export async function startTestService(matchMilliseconds = 1000) {
  const provider = startMockProvider();
  const allowedOrigins = [PAGE_ORIGIN];
  const usage: CallUsage[] = [];
  const receivedMessages: string[] = [];
  const items = createMemoryItemStore();
  const userItems = createMemoryItemStore();
  const shareWrapper = createLocalShareWrapper(generateRandomBytes(32));
  const vault: VaultDependencies = {
    records: items,
    userItems,
    shareWrapper,
    windowOrigin: 'https://vault.fiducy.example'
  };
  const keyring = await loadAppKeyring(generateShareSecret());
  const secrets = createLocalSecretSource(generateRandomBytes(32), 'app-key-check');
  await createAppKeyStore(items, secrets).approve(USER.appID, exportAppPublicKey(keyring));
  const registry = createProviderRegistry({ openai: provider.baseURL, gemini: provider.baseURL });

  let enclaveKeyPair = await createKeyPairFromSeed(generateRandomBytes(32));
  const ticketSecrets = createLocalSecretSource(generateRandomBytes(32), 'ticket-key');
  const createService = () => {
    const appKeys = createAppKeyStore(items, secrets);
    vault.records = createSignedItemStore(items, appKeys.tamperCheck);
    vault.userItems = createSignedItemStore(userItems, appKeys.tamperCheck);
    return createEnclaveService({
      vault,
      ticketKeys: createTicketKeySource(vault.records, ticketSecrets),
      enclaveKeyPair,
      providerRegistry: registry,
      authenticateApp: async (appSecret) => APPS[appSecret] ?? null,
      appKeys,
      isDashboard: (headers) => headers.get('authorization') === `Bearer ${DASHBOARD_TOKEN}`,
      readApp: async () => ({ name: 'Example app', allowedOrigins }),
      recordUsage: async (call) => {
        usage.push(call);
      },
      matchMilliseconds
    });
  };
  let service = createService();

  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/attestation') return attest(url.searchParams.get('nonce') ?? '');
      if (request.method === 'POST') {
        const bytes = await request.clone().arrayBuffer();
        if (url.pathname !== '/sessions')
          receivedMessages.push(Buffer.from(bytes).toString('latin1'));
      }
      return (await service(request)) ?? new Response('Not found', { status: 404 });
    }
  });
  const gatewayURL = `http://localhost:${server.port}`;

  async function attest(nonce: string) {
    const payload = buildPayload({ nonce: encodeText(nonce) });
    payload.set('user_data', await hashEnclaveKeyForAttestation(enclaveKeyPair.publicKey));
    const document = Buffer.from(await buildDocument({ payload })).toString('base64');
    const headers = { 'access-control-allow-origin': '*' };
    return Response.json({ data: { format: 'aws-nitro-cbor', document } }, { headers });
  }

  const connection = {
    gatewayURL,
    enclaveKeys: createEnclaveKeySource({
      gatewayURL,
      enclavePCR0: TEST_PCR0,
      enclavePCR16: TEST_PCR16,
      verifyAttestation: (input) => verifyGatewayWithRoot(input, TEST_ROOT_FINGERPRINT)
    })
  };

  function requestSession(input: object, appSecret = APP_SECRET) {
    return fetch(`${gatewayURL}/sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appSecret}` },
      body: JSON.stringify({ pageOrigin: PAGE_ORIGIN, ...input })
    });
  }

  async function startSession(recordID: string | null = null): Promise<ConnectSession> {
    const response = await requestSession({ userID: USER.userID, recordID });
    const { data } = await response.json();
    return { ...USER, sessionID: data.sessionID };
  }

  async function finish(recordID: string) {
    const hasMethods = (await vault.userItems.read(METHODS_KEY)) !== null;
    const device = { kind: 'device', proof: 'proof', wrappedWrappingKey: 'wrapped' } as const;
    const code = { ...device, kind: 'recovery_code', proof: 'code' } as const;
    const finished = await finishRecord(vault, {
      context: { ...USER, recordID },
      wrappedUserShare: 'wrapped',
      firstMethods: hasMethods ? [] : [device, code]
    });
    if (!finished.ok) throw new Error(finished.error);
  }

  async function connect(providerName = 'openai') {
    const session = await startSession();
    const connected = await connectKey(connection, session, providerName, API_KEY);
    if (!connected.ok) throw new Error(connected.error);
    const { recordID, handle, userShare } = connected.value;
    await finish(recordID);
    const issued = await requestTicket(connection, session, recordID, userShare.slice());
    if (!issued.ok) throw new Error(issued.error);
    const accepted = await acceptHandle(keyring, handle, USER);
    if (!accepted.ok) throw new Error(accepted.error);
    return { ...issued.value, ...accepted.value, userShare, session, handle };
  }

  function createAppInput(storedShare: string, requestID: string, rules: CallRules = {}) {
    const { enclaveKeys } = connection;
    const appSecret = APP_SECRET;
    return {
      gatewayURL,
      enclaveKeys,
      appSecret,
      keyring,
      storedShare,
      user: USER,
      requestID,
      rules
    };
  }

  async function call(
    { ticket, storedShare }: { ticket: string; storedShare: string },
    { requestID = createRequestID(), rules, body, target, promptFrom = 'app' }: CallOptions = {}
  ) {
    const prompt = createPrompt(body, target);
    const appInput = createAppInput(storedShare, requestID, rules);
    const isFromPage = promptFrom === 'page';
    const pagePrompt = isFromPage ? prompt : null;
    const [user, app] = await Promise.all([
      sendUserHalf(connection, { ticket, requestID, call: pagePrompt }),
      isFromPage
        ? sendAppHalfWithoutPrompt(appInput)
        : createProviderFetch(appInput)(`${gatewayURL}${prompt.target}`, prompt)
    ]);
    return { user, app };
  }

  return {
    allowedOrigins,
    acceptHandle: (handle: string) => acceptHandle(keyring, handle, USER),
    call,
    connect,
    connection,
    finish,
    items,
    userItems,
    pageInput: {
      gatewayURL,
      enclavePCR0: TEST_PCR0,
      enclavePCR16: TEST_PCR16,
      rootFingerprint: TEST_ROOT_FINGERPRINT
    },
    createAppInput,
    keyring,
    provider,
    requestSession,
    receivedMessages,
    restart: async () => {
      enclaveKeyPair = await createKeyPairFromSeed(generateRandomBytes(32));
      service = createService();
    },
    startSession,
    stop: async () => {
      await server.stop(true);
      await provider.server.stop(true);
    },
    usage,
    vault
  };
}

const METHODS_KEY = JSON.stringify(['unlock-methods', USER.appID, USER.userID]);

export function createPrompt(
  body: object = { model: 'gpt-5', messages: [{ role: 'user', content: 'Private question' }] },
  target = '/openai/v1/chat/completions'
): ProviderCall {
  const headers: ProviderCall['headers'] = [['content-type', 'application/json']];
  return { method: 'POST', target, headers, body: encodeText(JSON.stringify(body)) };
}

export function readCode(response: Response): string | null {
  return response.headers.get('x-fiducy-error');
}
