import { GATEWAY_ERROR_HEADER, GATEWAY_FAILURE_ERROR } from '@fiducy/core';
import { SESSION_ID_HEADER, VAULT_ROUTES } from '@fiducy/enclave-channel';
import type { VaultClient } from '@fiducy/user-share';

export function createVaultClient(
  gatewayURL: string,
  sessionID: string,
  finishToken = ''
): VaultClient {
  const post = <Data>(route: string, input: object) =>
    postToWindowRoute<Data>(gatewayURL, sessionID, route, input);
  return {
    createChallenge: () => post(VAULT_ROUTES.challenge, {}),
    unlock: (recordID, proof) => post(VAULT_ROUTES.unlock, { recordID, proof }),
    finishRecord: ({ wrappedUserShare, firstMethods }) =>
      post(VAULT_ROUTES.finish, { wrappedUserShare, firstMethods, finishToken }),
    addMethod: (manageToken, newMethod) => post(VAULT_ROUTES.methods, { manageToken, newMethod })
  };
}

async function postToWindowRoute<Data>(
  gatewayURL: string,
  sessionID: string,
  route: string,
  input: object
): Promise<Data> {
  const response = await fetch(new URL(route, gatewayURL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', [SESSION_ID_HEADER]: sessionID },
    body: JSON.stringify(input),
    redirect: 'error'
  });
  if (!response.ok) {
    throw new Error(response.headers.get(GATEWAY_ERROR_HEADER) ?? GATEWAY_FAILURE_ERROR);
  }
  return ((await response.json()) as { data: Data }).data;
}
