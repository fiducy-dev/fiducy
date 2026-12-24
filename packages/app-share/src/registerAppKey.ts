import { GATEWAY_ERROR_HEADER, GATEWAY_FAILURE_ERROR, fail, succeed } from '@fiducy/core';
import type { Result } from '@fiducy/core';
import { APP_KEY_CHALLENGE_ROUTE, APP_KEY_ROUTE, bindToAppKey } from '@fiducy/enclave-channel';
import { createKeyFingerprint, decodeBase64URL } from '@fiducy/enclave-channel';
import { encodeBase64URL, openMessage } from '@fiducy/enclave-channel';
import type { AppKeyAnswers, AppKeyChallenge, AppKeyStatus } from '@fiducy/enclave-channel';

import { exportAppPublicKey } from './appKey.ts';
import type { AppKey, RegisterAppKeyInput, RegisteredAppKey } from './types.ts';

export async function registerAppKey(
  input: RegisterAppKeyInput
): Promise<Result<RegisteredAppKey, string>> {
  const { appID, keyring } = input;
  const { current, previous } = keyring;
  const fingerprint = await createKeyFingerprint(current.publicKey);
  const publicKey = exportAppPublicKey(keyring);
  const started = await post<AppKeyChallenge | AppKeyStatus>(input, APP_KEY_CHALLENGE_ROUTE, {
    publicKey
  });
  if (!started.ok) return started;
  if ('status' in started.value) return succeed({ ...started.value, fingerprint });

  const { token, newKeyTest, currentKeyTest } = started.value;
  const newKeyBinding = bindToAppKey('new key', appID, fingerprint);
  const newKeyAnswer = await answerTest([current], newKeyTest, newKeyBinding);
  if (!newKeyAnswer) return fail('app-key-not-proven');
  const currentKeyBinding = bindToAppKey('current key', appID, fingerprint);
  const currentKeyAnswer = await answerTest(previous, currentKeyTest, currentKeyBinding);
  const answers: AppKeyAnswers = { token, newKeyAnswer, currentKeyAnswer };
  const finished = await post<AppKeyStatus>(input, APP_KEY_ROUTE, answers);
  return finished.ok ? succeed({ ...finished.value, fingerprint }) : finished;
}

async function answerTest(
  appKeys: AppKey[],
  test: string | null,
  binding: ReturnType<typeof bindToAppKey>
): Promise<string | null> {
  const message = test ? decodeBase64URL(test) : null;
  if (!message) return null;
  for (const appKey of appKeys) {
    const opened = await openMessage(appKey, message, binding);
    if (opened.ok) return encodeBase64URL(opened.value);
  }
  return null;
}

async function post<Data>(
  { gatewayURL, appSecret }: RegisterAppKeyInput,
  route: string,
  body: object
): Promise<Result<Data, string>> {
  const response = await fetch(new URL(route, gatewayURL), {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: `Bearer ${appSecret}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    return fail(response.headers.get(GATEWAY_ERROR_HEADER) ?? GATEWAY_FAILURE_ERROR);
  }
  return succeed(((await response.json()) as { data: Data }).data);
}
