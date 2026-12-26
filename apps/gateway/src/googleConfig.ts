import { CONFIDENTIAL_SPACE_CONFIG_VARIABLE } from '@fiducy/core/attestation';
import { createGoogleKeyService, readLauncherIdentityToken } from '@fiducy/google-cloud';

import { DATABASE_URL_PURPOSE, GATEWAY_TOKEN_PURPOSE } from './constants';
import { GOOGLE_CONFIG_FIELDS, GOOGLE_CONFIG_METADATA_URL } from './constants';
import { OPTIONAL_GOOGLE_CONFIG_FIELDS } from './constants';
import { measureEnclaveConfig, parseConfigFields } from './enclaveConfig';
import { decryptGoogleBootSecret } from './googleCloud';

import type { GoogleKeyService } from '@fiducy/google-cloud';
import type { GoogleConfig } from './types';

export function readMeasuredGoogleConfig(raw: string, expectedMeasurement?: string): GoogleConfig {
  const measured = Buffer.from(measureEnclaveConfig(raw).expectedPCR).toString('hex');
  if (measured !== expectedMeasurement) {
    throw new Error(`The enclave config measures ${measured}, which is not the attested one`);
  }
  return parseConfigFields(raw, GOOGLE_CONFIG_FIELDS, OPTIONAL_GOOGLE_CONFIG_FIELDS);
}

async function fetchGoogleConfig(): Promise<string> {
  const response = await fetch(GOOGLE_CONFIG_METADATA_URL, {
    headers: { 'metadata-flavor': 'Google' }
  });
  if (!response.ok) throw new Error(`Instance metadata answered ${response.status}`);
  return response.text();
}

export async function applyGoogleConfig(
  config: GoogleConfig,
  keyService: GoogleKeyService
): Promise<void> {
  const { bootKey, gatewayTokenCiphertext, databaseURLCiphertext } = config;
  const [gatewayToken, databaseURL] = await Promise.all([
    decryptGoogleBootSecret(keyService, bootKey, gatewayTokenCiphertext, GATEWAY_TOKEN_PURPOSE),
    decryptGoogleBootSecret(keyService, bootKey, databaseURLCiphertext, DATABASE_URL_PURPOSE)
  ]);
  process.env.FIDUCY_GATEWAY_TOKEN = gatewayToken;
  process.env.DATABASE_URL = databaseURL;
  process.env.FIDUCY_GOOGLE_IDENTITY_PROVIDER = config.identityProvider;
  process.env.FIDUCY_GOOGLE_KMS_KEY = config.shareKey;
  process.env.FIDUCY_CONTROL_PLANE_URL = config.controlPlaneURL;
  process.env.FIDUCY_PUBLIC_HOST = config.publicHost;
  if (config.windowOrigin) process.env.FIDUCY_WINDOW_ORIGIN = config.windowOrigin;
}

export async function loadGoogleConfig(): Promise<void> {
  const expectedMeasurement = process.env[CONFIDENTIAL_SPACE_CONFIG_VARIABLE];
  const config = readMeasuredGoogleConfig(await fetchGoogleConfig(), expectedMeasurement);
  const { identityProvider } = config;
  const keyService = createGoogleKeyService({
    identityProvider,
    readIdentityToken: readLauncherIdentityToken
  });
  await applyGoogleConfig(config, keyService);
  console.log(`Loaded the enclave config; it measures ${expectedMeasurement}`);
}
