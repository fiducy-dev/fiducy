import { GATEWAY_ERROR_HEADER } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import { sealAppHalf } from './appHalf.ts';
import type { AppKeyring } from './appKey.ts';
import type { EnclaveKeySource } from './enclaveKey.ts';
import { openStoredShare } from './storedShare.ts';
import type { AppUser, CallRules, ProviderCall } from './types.ts';

export const APP_HALF_ROUTE = '/app-half';
export const REQUEST_ID_HEADER = 'x-fiducy-request-id';
export const UNKNOWN_ENCLAVE_KEY_ERROR = 'unknown-enclave-key';

// 16 random bytes or more, in base64url.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
// Provider SDKs put their "API key" in one of these. Here it holds the app's own Fiducy secret,
// which the enclave reads before it opens anything.
const APP_SECRET_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'];

export interface AppHalfInput {
  gatewayURL: string;
  appSecret: string;
  keyring: AppKeyring;
  enclaveKeys: EnclaveKeySource;
  storedShare: string;
  user: AppUser;
  // Made by the page, which sends the same ID to the enclave with its ticket.
  requestId: string;
  rules: CallRules;
}

export type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// For apps whose server writes the prompt: a fetch to hand to a provider SDK such as OpenAI's.
// The enclave streams the provider's answer back to it.
export function createProviderFetch(input: AppHalfInput): ProviderFetch {
  requireRequestId(input.requestId);
  const gatewayOrigin = new URL(input.gatewayURL).origin;
  let isUsed = false;

  return async (target, init) => {
    const request = new Request(target, init);
    const url = new URL(request.url);
    if (url.origin !== gatewayOrigin) {
      throw new Error(`The app share only goes to ${gatewayOrigin}, not ${url.origin}`);
    }
    if (isUsed) {
      throw new Error('A request ID covers one call. Ask the page for a new one.');
    }
    isUsed = true;
    const headers = [...request.headers].filter(([name]) => !APP_SECRET_HEADERS.includes(name));
    const body = new Uint8Array(await request.arrayBuffer());
    const call = { method: request.method, target: `${url.pathname}${url.search}`, headers, body };
    return forbidRetry(await sendAppHalf(input, call, request.signal));
  };
}

// For apps whose page writes the prompt: the server only adds its app share and rules, and the
// enclave streams the answer to the page.
export async function sendAppHalfWithoutPrompt(
  input: AppHalfInput,
  signal?: AbortSignal
): Promise<Response> {
  requireRequestId(input.requestId);
  return sendAppHalf(input, null, signal);
}

async function sendAppHalf(
  input: AppHalfInput,
  call: ProviderCall | null,
  signal?: AbortSignal
): Promise<Response> {
  const first = await sealAndSend(input, call, signal);
  if (first.response.headers.get(GATEWAY_ERROR_HEADER) !== UNKNOWN_ENCLAVE_KEY_ERROR) {
    return first.response;
  }
  // The enclave restarted and has a new key. It refused before using up the request ID.
  await first.response.body?.cancel();
  await input.enclaveKeys.forget(first.enclaveKeyId);
  return (await sealAndSend(input, call, signal)).response;
}

async function sealAndSend(
  input: AppHalfInput,
  call: ProviderCall | null,
  signal?: AbortSignal
): Promise<{ response: Response; enclaveKeyId: Bytes }> {
  const { user, requestId, rules } = input;
  const enclaveKey = await input.enclaveKeys.read();
  if (!enclaveKey.ok) throw new Error(enclaveKey.error);
  const opened = await openStoredShare(input.keyring, input.storedShare, user);
  if (!opened.ok) throw new Error(`The stored app share could not be opened: ${opened.error}`);

  const { recordId, appShare } = opened.value;
  const content = { appShare, rules, call };
  const appHalf = await sealAppHalf(enclaveKey.value, content, { ...user, recordId }, requestId);
  appShare.fill(0);

  const response = await fetch(new URL(APP_HALF_ROUTE, input.gatewayURL), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.appSecret}`,
      'content-type': 'application/octet-stream',
      [REQUEST_ID_HEADER]: requestId
    },
    body: appHalf,
    signal,
    // Following a redirect would send the app half to a server nobody checked.
    redirect: 'error'
  });
  return { response, enclaveKeyId: enclaveKey.value.id };
}

// OpenAI's and Anthropic's SDKs retry some errors unless this header says no. A retry can't work,
// because the request ID is used up, and its error would hide the real one.
function forbidRetry({ body, status, statusText, headers }: Response): Response {
  const response = new Response(body, { status, statusText, headers });
  response.headers.set('x-should-retry', 'false');
  return response;
}

function requireRequestId(requestId: string): void {
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    throw new Error('The request ID must be 22 to 64 base64url characters');
  }
}
