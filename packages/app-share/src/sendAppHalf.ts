import { GATEWAY_ERROR_HEADER } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import { sealAppHalf } from './appHalf.ts';
import { openStoredShare } from './storedShare.ts';
import type { AppHalfInput, AppKeyring, AppUser, CallRules } from './types.ts';
import type { EnclaveKeySource, ProviderCall, ProviderFetch } from './types.ts';

export const APP_HALF_ROUTE = '/app-half';
export const REQUEST_ID_HEADER = 'x-fiducy-request-id';
export const UNKNOWN_ENCLAVE_KEY_ERROR = 'unknown-enclave-key';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const APP_SECRET_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'];

export function createProviderFetch(input: AppHalfInput): ProviderFetch {
  requireRequestID(input.requestID);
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

export async function sendAppHalfWithoutPrompt(
  input: AppHalfInput,
  signal?: AbortSignal
): Promise<Response> {
  requireRequestID(input.requestID);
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
  await first.response.body?.cancel();
  await input.enclaveKeys.forget(first.enclaveKeyID);
  return (await sealAndSend(input, call, signal)).response;
}

async function sealAndSend(
  input: AppHalfInput,
  call: ProviderCall | null,
  signal?: AbortSignal
): Promise<{ response: Response; enclaveKeyID: Bytes }> {
  const { user, requestID, rules } = input;
  const enclaveKey = await input.enclaveKeys.read();
  if (!enclaveKey.ok) throw new Error(enclaveKey.error);
  const opened = await openStoredShare(input.keyring, input.storedShare, user);
  if (!opened.ok) throw new Error(`The stored app share could not be opened: ${opened.error}`);

  const { recordID, appShare } = opened.value;
  const content = { appShare, rules, call };
  const appHalf = await sealAppHalf(enclaveKey.value, content, { ...user, recordID }, requestID);
  appShare.fill(0);

  const response = await fetch(new URL(APP_HALF_ROUTE, input.gatewayURL), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.appSecret}`,
      'content-type': 'application/octet-stream',
      [REQUEST_ID_HEADER]: requestID
    },
    body: appHalf,
    signal,
    redirect: 'error'
  });
  return { response, enclaveKeyID: enclaveKey.value.id };
}

function forbidRetry({ body, status, statusText, headers }: Response): Response {
  const response = new Response(body, { status, statusText, headers });
  response.headers.set('x-should-retry', 'false');
  return response;
}

function requireRequestID(requestID: string): void {
  if (!REQUEST_ID_PATTERN.test(requestID)) {
    throw new Error('The request ID must be 22 to 64 base64url characters');
  }
}
