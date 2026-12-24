import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import { bindToAppKey, createKeyFingerprint, decodeBase64URL } from '@fiducy/enclave-channel';
import { decodeJSON, encodeBase64URL, encodeJSON, hashBytes } from '@fiducy/enclave-channel';
import { generateRandomBytes, isObject, isText, sealMessage } from '@fiducy/enclave-channel';
import type { AppKeyChallenge, AppKeyStatus } from '@fiducy/enclave-channel';

import type { AppKeyStore, AppKeyTest, FailureCode, PendingChallenge } from './types.ts';

const ANSWER_LENGTH = 32;
const CHALLENGE_MILLISECONDS = 5 * 60 * 1000;
const CHALLENGE_LABEL = 'app key challenge';

export async function startRegistration(
  appKeys: AppKeyStore,
  appID: string,
  { publicKey }: Record<string, unknown>
): Promise<Result<AppKeyChallenge | AppKeyStatus, FailureCode>> {
  const decoded = isText(publicKey) ? decodeBase64URL(publicKey) : null;
  if (!decoded || !isText(publicKey)) return fail('malformed');
  const approved = await appKeys.readApproved(appID);
  if (!approved.ok) return approved;
  const currentKey = approved.value?.publicKey ?? null;
  if (currentKey === publicKey) return succeed({ status: 'approved' });

  const fingerprint = await createKeyFingerprint(decoded);
  const newTest = await createTest('new key', publicKey, appID, fingerprint);
  if (!newTest) return fail('malformed');
  const currentTest = currentKey
    ? await createTest('current key', currentKey, appID, fingerprint)
    : null;
  const challenge: PendingChallenge = {
    appID,
    publicKey,
    currentKey,
    newKeyAnswerHash: newTest.answerHash,
    currentKeyAnswerHash: currentTest?.answerHash ?? null,
    expiresAt: Date.now() + CHALLENGE_MILLISECONDS
  };
  const content = encodeBase64URL(encodeJSON(challenge));
  const check = await appKeys.tamperCheck.sign([CHALLENGE_LABEL, content]);
  if (!check.ok) return check;
  return succeed({
    token: `${content}.${check.value}`,
    newKeyTest: newTest.sealed,
    currentKeyTest: currentTest?.sealed ?? null
  });
}

export async function finishRegistration(
  appKeys: AppKeyStore,
  appID: string,
  { token, newKeyAnswer, currentKeyAnswer }: Record<string, unknown>
): Promise<Result<AppKeyStatus, FailureCode>> {
  const opened = await openChallenge(appKeys, token);
  if (!opened.ok) return opened;
  const challenge = opened.value;
  if (challenge.appID !== appID || challenge.expiresAt <= Date.now()) {
    return fail('app-key-not-proven');
  }
  if (!(await isAnswer(newKeyAnswer, challenge.newKeyAnswerHash))) {
    return fail('app-key-not-proven');
  }
  const approved = await appKeys.readApproved(appID);
  if (!approved.ok) return approved;
  if ((approved.value?.publicKey ?? null) !== challenge.currentKey) return fail('app-key-changed');

  const hasProvenBoth = await isAnswer(currentKeyAnswer, challenge.currentKeyAnswerHash);
  const saved = hasProvenBoth
    ? await appKeys.approve(appID, challenge.publicKey)
    : await appKeys.savePending(appID, challenge.publicKey);
  return saved.ok ? succeed({ status: hasProvenBoth ? 'approved' : 'pending' }) : saved;
}

async function openChallenge(
  { tamperCheck }: AppKeyStore,
  token: unknown
): Promise<Result<PendingChallenge, FailureCode>> {
  const [content, check, ...extra] = isText(token) ? token.split('.') : [];
  if (!content || !check || extra.length > 0) return fail('malformed');
  const verified = await tamperCheck.verify([CHALLENGE_LABEL, content], check);
  if (!verified.ok) return verified;
  const decoded = verified.value ? decodeBase64URL(content) : null;
  const challenge = decoded ? decodeJSON(decoded) : null;
  if (!isObject(challenge)) return fail('app-key-not-proven');
  return succeed(challenge as unknown as PendingChallenge);
}

async function createTest(
  name: Parameters<typeof bindToAppKey>[0],
  encodedKey: string,
  appID: string,
  fingerprint: string
): Promise<AppKeyTest | null> {
  const publicKey = decodeBase64URL(encodedKey) ?? new Uint8Array();
  const answer = generateRandomBytes(ANSWER_LENGTH);
  const answerHash = encodeBase64URL(await hashBytes(answer));
  const binding = bindToAppKey(name, appID, fingerprint);
  try {
    const recipient = { id: await hashBytes(publicKey), publicKey };
    return { answerHash, sealed: encodeBase64URL(await sealMessage(recipient, answer, binding)) };
  } catch {
    return null;
  }
}

async function isAnswer(answer: unknown, expectedHash: string | null): Promise<boolean> {
  const decoded: Bytes | null = isText(answer) ? decodeBase64URL(answer) : null;
  if (!decoded || !expectedHash) return false;
  return encodeBase64URL(await hashBytes(decoded)) === expectedHash;
}
