import { createLocalKeyWrapper } from '@fiducy/core';
import { KEY_PAIR_SEED_LENGTH, createKeyPairFromSeed } from '@fiducy/enclave-channel';
import { generateRandomBytes, hashEnclaveKeyForAttestation } from '@fiducy/enclave-channel';
import { createProviderRegistry } from '@fiducy/providers';
import { answerMockProviderRequest } from '@fiducy/testing';

import { createEnclaverAttestation } from './attestation';
import { createCachingKeyWrapper } from './cachingKeyWrapper';
import { GATEWAY_TOKEN_PURPOSE, MOCK_PROVIDER_PATH_PREFIX } from './constants';
import { SHARE_CACHE_MAXIMUM_ENTRIES, SHARE_CACHE_TIME_TO_LIVE_MILLISECONDS } from './constants';
import { KEY_UPLOAD_BUCKET_CAPACITY, KEY_UPLOAD_MAXIMUM_TRACKED_CLIENTS } from './constants';
import { KEY_UPLOAD_REFILL_PER_SECOND } from './constants';
import { createDynamoBlobStore } from './dynamoBlobStore';
import { createDynamoClient, createDynamoKeyStore } from './dynamoKeyStore';
import { createDynamoSpendCounter } from './dynamoSpendCounter';
import { createConfidentialSpaceAttestation, createGoogleKeyWrapper } from './googleCloud';
import { readGoogleSettings } from './googleCloud';
import { createKmsClient, createKmsKeyWrapper, decryptBootSecret } from './kmsKeyWrapper';
import { readMasterKey } from './masterKey';
import { createMemoryAppDirectory, createMemoryBlobStore } from './memoryStores';
import { createMemoryKeyStore, createMemoryUsageLedger } from './memoryStores';
import { createPostgresBlobStore } from './postgresBlobStore';
import { readDatabaseURL } from './postgresDatabase';
import { createPostgresKeyStore } from './postgresKeyStore';
import { createPostgresSpendCounter } from './postgresSpendCounter';
import { createRemoteAppDirectory } from './remoteAppDirectory';
import { createRemoteKeyEvents } from './remoteKeyEvents';
import { createRemoteUsageLedger } from './remoteUsageLedger';
import { createGateway } from './router';
import { createMemorySpendCounter } from './spendCounters';
import { createThreeShareHandler, createVaultFromEnvironment } from './threeShares';
import { startTlsFront } from './tlsFront';
import { createTokenBucketRateLimiter } from './tokenBucketRateLimiter';

import type { Bytes, KeyWrapper } from '@fiducy/core';
import type { AppRegistration, ControlPlaneConnection, GatewayRuntime } from './types';
import type { BlobStore, KeyStore, KmsSettings, SpendCounter } from './types';
import type { AttestationSource, GoogleSettings, RequestHandler } from './types';

function readKmsSettings(): KmsSettings | null {
  const keyID = process.env.FIDUCY_KMS_KEY_ID;
  if (!keyID) return null;
  const endpoint = process.env.AWS_KMS_ENDPOINT ?? 'http://127.0.0.1:9999';
  const region = process.env.AWS_REGION ?? 'us-east-1';
  return { client: createKmsClient(endpoint, region), keyID };
}

function readAppRegistrations(): AppRegistration[] {
  return JSON.parse(process.env.FIDUCY_APPS_JSON ?? '[]');
}

async function readGatewayToken(kms: KmsSettings | null): Promise<string | undefined> {
  const ciphertext = process.env.FIDUCY_GATEWAY_TOKEN_CIPHERTEXT;
  if (!ciphertext) return process.env.FIDUCY_GATEWAY_TOKEN;
  if (!kms) throw new Error('FIDUCY_GATEWAY_TOKEN_CIPHERTEXT needs FIDUCY_KMS_KEY_ID');
  return decryptBootSecret(kms.client, kms.keyID, ciphertext, GATEWAY_TOKEN_PURPOSE);
}

async function readControlPlaneConnection(
  kms: KmsSettings | null
): Promise<ControlPlaneConnection | null> {
  const controlPlaneURL = process.env.FIDUCY_CONTROL_PLANE_URL;
  if (!controlPlaneURL) return null;
  const gatewayToken = await readGatewayToken(kms);
  if (!gatewayToken) throw new Error('Set FIDUCY_GATEWAY_TOKEN to match the control plane');
  return { controlPlaneURL, gatewayToken };
}

function selectKeyStore(): KeyStore {
  const tableName = process.env.FIDUCY_KEYS_TABLE;
  const databaseURL = readDatabaseURL();
  if (tableName) {
    const client = createDynamoClient(process.env.AWS_REGION ?? 'us-east-1');
    return createDynamoKeyStore({ client, tableName });
  }
  if (databaseURL) return createPostgresKeyStore({ databaseURL });
  return createMemoryKeyStore();
}

function selectBlobStore(): BlobStore {
  const tableName = process.env.FIDUCY_KEYS_TABLE;
  const databaseURL = readDatabaseURL();
  if (!tableName && databaseURL) return createPostgresBlobStore({ databaseURL });
  if (!tableName) return createMemoryBlobStore();
  const client = createDynamoClient(process.env.AWS_REGION ?? 'us-east-1');
  return createDynamoBlobStore({ client, tableName });
}

function selectSpendCounter(): SpendCounter {
  const tableName = process.env.FIDUCY_KEYS_TABLE;
  const databaseURL = readDatabaseURL();
  if (!tableName && databaseURL) return createPostgresSpendCounter({ databaseURL });
  if (!tableName) return createMemorySpendCounter();
  const client = createDynamoClient(process.env.AWS_REGION ?? 'us-east-1');
  return createDynamoSpendCounter({ client, tableName });
}

function selectKeyWrapper(kms: KmsSettings | null, google: GoogleSettings | null): KeyWrapper {
  if (!kms && !google) return createLocalKeyWrapper(readMasterKey());
  return createCachingKeyWrapper({
    keyWrapper: google ? createGoogleKeyWrapper(google) : createKmsKeyWrapper(kms as KmsSettings),
    timeToLiveMilliseconds: SHARE_CACHE_TIME_TO_LIVE_MILLISECONDS,
    maximumEntries: SHARE_CACHE_MAXIMUM_ENTRIES
  });
}

function selectAttestation(isGoogle: boolean, userData?: Bytes): AttestationSource | undefined {
  if (isGoogle) return createConfidentialSpaceAttestation(userData);
  const enclaveAPIURL = process.env.FIDUCY_ENCLAVE_API_URL;
  return enclaveAPIURL ? createEnclaverAttestation(enclaveAPIURL, userData) : undefined;
}

function readMockProviderURL(): string | null {
  const publicURL = process.env.FIDUCY_GATEWAY_PUBLIC_URL;
  if (process.env.FIDUCY_MOCK_PROVIDERS !== 'true') return null;
  if (!publicURL) throw new Error('FIDUCY_MOCK_PROVIDERS needs FIDUCY_GATEWAY_PUBLIC_URL');
  return publicURL;
}

function withMockProvider(gateway: RequestHandler, mockProviderURL: string | null): RequestHandler {
  if (!mockProviderURL) return gateway;
  return async (request) => {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith(MOCK_PROVIDER_PATH_PREFIX)) return gateway(request);
    return answerMockProviderRequest(pathname, await request.text());
  };
}

export async function createGatewayFromEnvironment(): Promise<GatewayRuntime> {
  const google = readGoogleSettings();
  const kms = readKmsSettings();
  if (kms && google) throw new Error('Set the key service of one cloud, not of two');
  const connection = await readControlPlaneConnection(kms);
  const mockProviderURL = readMockProviderURL();
  const usageLedger = connection
    ? createRemoteUsageLedger({ ...connection, flushIntervalMilliseconds: 5000 })
    : null;
  const keyWrapper = selectKeyWrapper(kms, google);
  const appDirectory = connection
    ? createRemoteAppDirectory({ ...connection, refreshIntervalMilliseconds: 30000 })
    : await createMemoryAppDirectory(readAppRegistrations());
  const providerRegistry = createProviderRegistry(
    mockProviderURL ? { openai: mockProviderURL, anthropic: mockProviderURL } : undefined
  );
  const ledger = usageLedger ?? createMemoryUsageLedger();
  const enclaveKeyPair = await createKeyPairFromSeed(generateRandomBytes(KEY_PAIR_SEED_LENGTH));
  const windowOrigin = process.env.FIDUCY_WINDOW_ORIGIN;
  const attestedData = windowOrigin
    ? await hashEnclaveKeyForAttestation(enclaveKeyPair.publicKey)
    : undefined;
  const answerThreeShareRequest = windowOrigin
    ? createThreeShareHandler({
        ...(await createVaultFromEnvironment(windowOrigin, google)),
        controlPlaneToken: connection?.gatewayToken,
        enclaveKeyPair,
        appDirectory,
        usageLedger: ledger,
        providerRegistry
      })
    : undefined;
  const gateway = createGateway({
    answerThreeShareRequest,
    keyWrapper,
    keyStore: selectKeyStore(),
    spendCounter: selectSpendCounter(),
    keyEvents: connection ? createRemoteKeyEvents(connection) : undefined,
    appDirectory,
    usageLedger: ledger,
    providerRegistry,
    attest: selectAttestation(google !== null, attestedData),
    mockProviders: mockProviderURL !== null,
    controlPlaneToken: connection?.gatewayToken,
    rateLimiter: createTokenBucketRateLimiter({
      capacity: KEY_UPLOAD_BUCKET_CAPACITY,
      refillPerSecond: KEY_UPLOAD_REFILL_PER_SECOND,
      maximumTrackedClients: KEY_UPLOAD_MAXIMUM_TRACKED_CLIENTS
    })
  });
  return {
    handleRequest: withMockProvider(gateway, mockProviderURL),
    usageLedger,
    keyWrapper,
    keyWrapperName: kms || google ? 'KMS' : 'a local master key'
  };
}

export async function startTlsFrontFromEnvironment(keyWrapper: KeyWrapper): Promise<void> {
  const directory = process.env.FIDUCY_TLS_STATE_DIR;
  const caddyConfigPath = process.env.FIDUCY_CADDY_CONFIG;
  if (!directory || !caddyConfigPath) return;
  const publicHost = process.env.FIDUCY_PUBLIC_HOST;
  if (!publicHost) throw new Error('Set FIDUCY_PUBLIC_HOST to the hostname Caddy serves');
  const blobStore = selectBlobStore();
  await startTlsFront({ directory, caddyConfigPath, publicHost, blobStore, keyWrapper });
}
