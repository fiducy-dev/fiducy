import { GATEWAY_ERROR_HEADER } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import { sealAppHalf } from './appHalf.ts';
import type { AppKeyring } from './appKey.ts';
import type { EnclaveKeySource } from './enclaveKey.ts';
import { openStoredShare } from './storedShare.ts';
import type { AppUser, ProviderCall } from './types.ts';

export const REQUEST_ID_HEADER = 'x-fiducy-request-id';
export const APP_HALF_HEADER = 'x-fiducy-app-half';
export const UNKNOWN_ENCLAVE_KEY_ERROR = 'unknown-enclave-key';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export interface ProviderFetchInput {
  gatewayURL: string;
  keyring: AppKeyring;
  enclaveKeys: EnclaveKeySource;
  storedShare: string;
  user: AppUser;
  // Made by the page, which sends the same ID to the enclave with its ticket.
  requestId: string;
}

export type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// A fetch to hand to a provider SDK such as OpenAI's. It adds the app half to one call.
export function createProviderFetch(input: ProviderFetchInput): ProviderFetch {
  if (!REQUEST_ID_PATTERN.test(input.requestId)) {
    throw new Error('The request ID must be 22 to 64 base64url characters');
  }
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

    const call: ProviderCall = {
      requestId: input.requestId,
      method: request.method,
      target: `${url.pathname}${url.search}`,
      body: new Uint8Array(await request.arrayBuffer())
    };

    const first = await sendCall(input, request, call);
    if (first.response.headers.get(GATEWAY_ERROR_HEADER) !== UNKNOWN_ENCLAVE_KEY_ERROR) {
      return first.response;
    }
    // The enclave restarted and has a new key. It refused before using up the request ID.
    await first.response.body?.cancel();
    await input.enclaveKeys.forget(first.enclaveKeyId);
    return (await sendCall(input, request, call)).response;
  };
}

async function sendCall(
  { keyring, enclaveKeys, storedShare, user }: ProviderFetchInput,
  request: Request,
  call: ProviderCall
): Promise<{ response: Response; enclaveKeyId: Bytes }> {
  const enclaveKey = await enclaveKeys.read();
  if (!enclaveKey.ok) throw new Error(enclaveKey.error);
  const opened = await openStoredShare(keyring, storedShare, user);
  if (!opened.ok) throw new Error(`The stored app share could not be opened: ${opened.error}`);

  const { recordId, appShare } = opened.value;
  const appHalf = await sealAppHalf(enclaveKey.value, appShare, { ...user, recordId }, call);
  appShare.fill(0);

  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, call.requestId);
  headers.set(APP_HALF_HEADER, appHalf);
  const response = await fetch(request.url, {
    method: request.method,
    headers,
    body: call.body.length > 0 ? call.body : undefined,
    signal: request.signal,
    // Following a redirect would send the prompt to a server nobody checked.
    redirect: 'error'
  });
  return { response, enclaveKeyId: enclaveKey.value.id };
}
