import { isListOf, isObject, isText } from '@fiducy/enclave-channel';
import type { NewUnlockMethod, UnlockProof } from '@fiducy/fiducy-share';

const MAXIMUM_TEXT_LENGTH = 4096;
const SECRET_KINDS = ['device', 'recovery_code'] as const;

export function parseUnlockProof(value: unknown): UnlockProof | null {
  if (!isObject(value)) return null;
  const { kind, proof, assertion } = value;
  if (kind === 'secret' && isShortText(proof)) return { kind, proof };
  if (kind !== 'passkey' || !isObject(assertion)) return null;
  const { credentialID, clientDataJSON, authenticatorData, signature } = assertion;
  if (!isShortText(credentialID) || !isShortText(clientDataJSON)) return null;
  if (!isShortText(authenticatorData) || !isShortText(signature)) return null;
  return { kind, assertion: { credentialID, clientDataJSON, authenticatorData, signature } };
}

export function parseUnlockMethods(value: unknown): NewUnlockMethod[] | null {
  if (!isListOf(value, isObject)) return null;
  const methods = value.map(parseUnlockMethod).filter((method) => method !== null);
  return methods.length === value.length ? methods : null;
}

export function parseUnlockMethod(value: unknown): NewUnlockMethod | null {
  if (!isObject(value) || !isShortText(value.wrappedWrappingKey)) return null;
  const { wrappedWrappingKey, proof, passkey } = value;
  const secretKind = SECRET_KINDS.find((kind) => kind === value.kind);
  if (secretKind && isShortText(proof)) return { kind: secretKind, proof, wrappedWrappingKey };
  if (value.kind !== 'passkey' || !isObject(passkey)) return null;
  const { credentialID, userHandle, publicKey, publicKeyAlgorithm } = passkey;
  if (!isShortText(credentialID) || !isShortText(userHandle) || !isShortText(publicKey))
    return null;
  if (typeof publicKeyAlgorithm !== 'number') return null;
  const stored = { credentialID, userHandle, publicKey, publicKeyAlgorithm };
  return { kind: 'passkey', passkey: stored, wrappedWrappingKey };
}

export function isShortText(value: unknown): value is string {
  return isText(value) && value.length > 0 && value.length <= MAXIMUM_TEXT_LENGTH;
}
