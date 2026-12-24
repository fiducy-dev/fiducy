import { GATEWAY_ERROR_HEADER } from '@fiducy/core';

import type { EnclaveKey, PostSealedInput } from './types.ts';

export const REQUEST_ID_HEADER = 'x-fiducy-request-id';
export const UNKNOWN_ENCLAVE_KEY_ERROR = 'unknown-enclave-key';

export async function postSealed(input: PostSealedInput): Promise<Response> {
  const first = await sealAndPost(input);
  if (first.response.headers.get(GATEWAY_ERROR_HEADER) !== UNKNOWN_ENCLAVE_KEY_ERROR) {
    return first.response;
  }
  await first.response.body?.cancel();
  await input.enclaveKeys.forget(first.enclaveKeyID);
  return (await sealAndPost(input)).response;
}

async function sealAndPost(input: PostSealedInput) {
  const enclaveKey = await readEnclaveKey(input);
  const response = await fetch(new URL(input.route, input.gatewayURL), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...input.headers },
    body: await input.seal(enclaveKey),
    signal: input.signal,
    redirect: 'error'
  });
  return { response, enclaveKeyID: enclaveKey.id };
}

async function readEnclaveKey({ enclaveKeys }: PostSealedInput): Promise<EnclaveKey> {
  const enclaveKey = await enclaveKeys.read();
  if (!enclaveKey.ok) throw new Error(enclaveKey.error);
  return enclaveKey.value;
}
