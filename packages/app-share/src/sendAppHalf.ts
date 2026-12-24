import type { Bytes } from '@fiducy/core';
import { REQUEST_ID_HEADER, postSealed } from '@fiducy/enclave-channel';
import type { EnclaveKey, ProviderCall } from '@fiducy/enclave-channel';

import { sealAppHalf } from './appHalf.ts';
import { openStoredShare } from './storedShare.ts';
import type { AppHalfInput, ProviderFetch } from './types.ts';

export const APP_HALF_ROUTE = '/app-half';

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
  const { gatewayURL, enclaveKeys, appSecret, requestID } = input;
  return postSealed({
    gatewayURL,
    enclaveKeys,
    route: APP_HALF_ROUTE,
    headers: { authorization: `Bearer ${appSecret}`, [REQUEST_ID_HEADER]: requestID },
    signal,
    seal: (enclaveKey) => sealWithAppShare(input, call, enclaveKey)
  });
}

async function sealWithAppShare(
  { keyring, storedShare, user, rules, requestID }: AppHalfInput,
  call: ProviderCall | null,
  enclaveKey: EnclaveKey
): Promise<Bytes> {
  const opened = await openStoredShare(keyring, storedShare, user);
  if (!opened.ok) throw new Error(`The stored app share could not be opened: ${opened.error}`);
  const { recordID, appShare } = opened.value;
  const content = { appShare, rules, call };
  const appHalf = await sealAppHalf(enclaveKey, content, { ...user, recordID }, requestID);
  appShare.fill(0);
  return appHalf;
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
