import { CONFIDENTIAL_SPACE_ATTESTATION_FORMAT } from '@fiducy/core/attestation';
import { CONFIDENTIAL_SPACE_AUDIENCE, encodeUserDataNonce } from '@fiducy/core/attestation';
import { createGoogleKeyService, createGoogleSecretSource } from '@fiducy/google-cloud';
import { createGoogleShareWrapper, readLauncherIdentityToken } from '@fiducy/google-cloud';
import { requestAttestationToken } from '@fiducy/google-cloud';

import { APP_KEY_CHECK_PURPOSE } from './constants';

import type { Bytes, KeyWrapper } from '@fiducy/core';
import type { GoogleKeyService } from '@fiducy/google-cloud';
import type { AttestationSource, GoogleSettings, ThreeShareKeyService } from './types';

export function readGoogleSettings(): GoogleSettings | null {
  const identityProvider = process.env.FIDUCY_GOOGLE_IDENTITY_PROVIDER;
  const keyName = process.env.FIDUCY_GOOGLE_KMS_KEY;
  if (!identityProvider && !keyName) return null;
  if (!identityProvider || !keyName) {
    throw new Error('Set both FIDUCY_GOOGLE_IDENTITY_PROVIDER and FIDUCY_GOOGLE_KMS_KEY');
  }
  const keyService = createGoogleKeyService({
    identityProvider,
    readIdentityToken: readLauncherIdentityToken
  });
  return { keyService, keyName };
}

export function createGoogleKeyWrapper({ keyService, keyName }: GoogleSettings): KeyWrapper {
  const describeApp = (appID: string) => ({ fiducyAppID: appID });
  return {
    wrap: (appID, bytes) => keyService.encrypt(keyName, describeApp(appID), bytes),
    unwrap: async (appID, wrapped) => {
      const opened = await keyService.decrypt(keyName, describeApp(appID), wrapped);
      return opened.ok ? opened : { ok: false, error: 'unwrap_failed' };
    }
  };
}

export function createGoogleThreeShareKeyService({
  keyService,
  keyName
}: GoogleSettings): ThreeShareKeyService {
  return {
    shareWrapper: createGoogleShareWrapper(keyService, keyName),
    appKeySecrets: createGoogleSecretSource(keyService, keyName, APP_KEY_CHECK_PURPOSE)
  };
}

export async function decryptGoogleBootSecret(
  keyService: GoogleKeyService,
  bootKeyName: string,
  ciphertext: string,
  purpose: string
): Promise<string> {
  const wrapped = new Uint8Array(Buffer.from(ciphertext, 'base64'));
  const opened = await keyService.decrypt(bootKeyName, { fiducyPurpose: purpose }, wrapped);
  if (!opened.ok) throw new Error(`The key service did not open ${purpose}: ${opened.error}`);
  return new TextDecoder().decode(opened.value);
}

export function createConfidentialSpaceAttestation(userData?: Bytes): AttestationSource {
  return async (nonce) => {
    const nonces = [
      ...(nonce ? [new TextDecoder().decode(nonce)] : []),
      ...(userData ? [encodeUserDataNonce(userData)] : [])
    ];
    const token = await requestAttestationToken({ audience: CONFIDENTIAL_SPACE_AUDIENCE, nonces });
    if (!token) return null;
    const document = new TextEncoder().encode(token);
    return { format: CONFIDENTIAL_SPACE_ATTESTATION_FORMAT, document };
  };
}
