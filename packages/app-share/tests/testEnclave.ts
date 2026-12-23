import { decryptSecret, encryptSecret, generateDataKey } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import { buildDocument, buildPayload } from '../../core/tests/attestation/buildDocument.ts';
import { TEST_PCR0 } from '../../core/tests/attestation/buildDocument.ts';
import { APP_HALF_ROUTE, REQUEST_ID_HEADER, UNKNOWN_ENCLAVE_KEY_ERROR } from '../src/enclave.ts';
import { createKeyPairFromSeed, hashEnclaveKeyForAttestation } from '../src/enclave.ts';
import { openAppHalf, sealHandle } from '../src/enclave.ts';
import type {
  AppHalfContent,
  AppShareContext,
  ProviderCall,
  SealingKeyPair
} from '../src/enclave.ts';
import { decodeBase64URL, encodeBase64URL, encodeText } from '../src/encoding.ts';

export { TEST_PCR0 };
export const TEST_PCR16 = '11'.repeat(48);

const MATCH_TIMEOUT_MILLISECONDS = 300;

interface StoredRecord {
  context: AppShareContext;
  fiducyShare: Bytes;
  encrypted: { ciphertext: Bytes; iv: Bytes };
}

interface UserHalf {
  context: AppShareContext;
  userShare: Bytes;
  // Set when the page writes the prompt.
  call: ProviderCall | null;
}

export function randomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function createRequestId(): string {
  return encodeBase64URL(randomBytes(16));
}

function combine(...shares: Bytes[]): Bytes {
  const combined = new Uint8Array(32);
  for (const share of shares) {
    for (const [index, byte] of share.entries()) combined[index] = (combined[index] ?? 0) ^ byte;
  }
  return combined;
}

function refuse(status: number, error: string): Response {
  return Response.json({ message: error }, { status, headers: { 'x-fiducy-error': error } });
}

// A stand-in for the real enclave, only complete enough to run the app share against. It splits
// the data key in three, matches the two halves of a call and answers as the AI provider would.
export async function startTestEnclave() {
  let keyPair: SealingKeyPair = await createKeyPairFromSeed(randomBytes(32));
  let attestedKey: Bytes | null = null;
  const records = new Map<string, StoredRecord>();
  const tickets = new Map<string, UserHalf>();
  const waitingHalves = new Map<string, UserHalf>();
  const usedRequestIds = new Set<string>();
  const receivedRequests: Array<{ headers: Record<string, string>; body: Bytes }> = [];
  const apiKeysUsed: string[] = [];
  const appHalvesOpened: AppHalfContent[] = [];
  let redirectTo: string | null = null;

  async function addKey(
    apiKey: string,
    appPublicKey: string,
    owner: Omit<AppShareContext, 'recordId'>
  ) {
    const recordId = `record_${encodeBase64URL(randomBytes(9))}`;
    const context = { ...owner, recordId };
    const dataKey = generateDataKey();
    const appShare = randomBytes(32);
    const userShare = randomBytes(32);
    const associatedData = encodeText(recordId);
    const plaintext = encodeText(apiKey);
    records.set(recordId, {
      context,
      fiducyShare: combine(dataKey, appShare, userShare),
      encrypted: await encryptSecret({ plaintext, dataKey, associatedData })
    });
    const publicKey = decodeBase64URL(appPublicKey);
    if (!publicKey) throw new Error('Bad app public key');
    return { recordId, handle: await sealHandle(publicKey, appShare, context), userShare };
  }

  function createTicket(context: AppShareContext, userShare: Bytes): string {
    const ticket = encodeBase64URL(randomBytes(32));
    tickets.set(ticket, { context, userShare, call: null });
    return ticket;
  }

  async function waitForUserHalf(requestId: string): Promise<UserHalf | null> {
    const deadline = Date.now() + MATCH_TIMEOUT_MILLISECONDS;
    while (Date.now() < deadline) {
      const userHalf = waitingHalves.get(requestId);
      if (userHalf) return userHalf;
      await Bun.sleep(5);
    }
    return null;
  }

  async function answerCall(request: Request): Promise<Response> {
    const body = new Uint8Array(await request.arrayBuffer());
    const requestId = request.headers.get(REQUEST_ID_HEADER) ?? '';
    receivedRequests.push({ headers: Object.fromEntries(request.headers), body });
    if (redirectTo) return Response.redirect(redirectTo, 307);
    if (usedRequestIds.has(requestId)) return refuse(409, 'request-id-used');

    const userHalf = await waitForUserHalf(requestId);
    if (!userHalf) return refuse(408, 'no-user-half');
    const appHalf = await openAppHalf(keyPair, body, userHalf.context, requestId);
    if (!appHalf.ok && appHalf.error === 'unknown_key') {
      return refuse(409, UNKNOWN_ENCLAVE_KEY_ERROR);
    }
    usedRequestIds.add(requestId);
    waitingHalves.delete(requestId);
    if (!appHalf.ok) return refuse(403, appHalf.error);
    appHalvesOpened.push(appHalf.value);

    const record = records.get(userHalf.context.recordId);
    if (!record) return refuse(404, 'no-record');
    const apiKey = await decryptSecret({
      ...record.encrypted,
      dataKey: combine(record.fiducyShare, appHalf.value.appShare, userHalf.userShare),
      associatedData: encodeText(userHalf.context.recordId)
    });
    if (!apiKey.ok) return refuse(403, apiKey.error);
    apiKeysUsed.push(new TextDecoder().decode(apiKey.value));
    // Exactly one side sends the prompt, and that side gets the answer.
    if (Boolean(appHalf.value.call) === Boolean(userHalf.call)) return refuse(400, 'one-prompt');
    if (!appHalf.value.call) return Response.json({ message: 'The page has the answer' });
    return new Response('data: Hello\n\ndata: from the provider\n\n', {
      headers: { 'content-type': 'text/event-stream' }
    });
  }

  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/enclave-key') {
        return Response.json({ data: { publicKey: encodeBase64URL(keyPair.publicKey) } });
      }
      if (url.pathname === '/attestation') {
        const payload = buildPayload({ nonce: encodeText(url.searchParams.get('nonce') ?? '') });
        const userData = await hashEnclaveKeyForAttestation(attestedKey ?? keyPair.publicKey);
        payload.set('user_data', userData);
        const document = Buffer.from(await buildDocument({ payload })).toString('base64');
        return Response.json({ data: { format: 'aws-nitro-cbor', document } });
      }
      if (url.pathname !== APP_HALF_ROUTE) return refuse(404, 'no-route');
      return answerCall(request);
    }
  });

  return {
    url: `http://localhost:${server.port}`,
    receivedRequests,
    apiKeysUsed,
    appHalvesOpened,
    addKey,
    createTicket,
    // What the page does for each call.
    sendUserHalf: (ticket: string, requestId: string, call: ProviderCall | null = null) => {
      const userHalf = tickets.get(ticket);
      if (userHalf) waitingHalves.set(requestId, { ...userHalf, call });
    },
    restart: async () => {
      keyPair = await createKeyPairFromSeed(randomBytes(32));
    },
    // Serve one key while attesting another, as a machine in the middle would.
    attestOtherKey: async () => {
      attestedKey = (await createKeyPairFromSeed(randomBytes(32))).publicKey;
    },
    redirectCalls: (location: string) => {
      redirectTo = location;
    },
    stop: () => server.stop(true)
  };
}
