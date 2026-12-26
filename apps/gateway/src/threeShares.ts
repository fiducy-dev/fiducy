import { createAppKeyStore, createEnclaveService } from '@fiducy/enclave-service';
import { createTicketKeySource } from '@fiducy/enclave-service';
import type { RegisteredApp as ThreeShareApp } from '@fiducy/enclave-service';
import { createAttestedKMSClient, createCachingShareWrapper } from '@fiducy/fiducy-share';
import { createDynamoItemStore, createKMSSecretSource } from '@fiducy/fiducy-share';
import { createKMSShareWrapper, createLocalSecretSource } from '@fiducy/fiducy-share';
import { createLocalShareWrapper, createMemoryItemStore } from '@fiducy/fiducy-share';

import { isControlPlaneCall } from './authentication';
import { APP_KEY_CHECK_PURPOSE, POSTGRES_VAULT_RECORDS_TABLE } from './constants';
import { POSTGRES_VAULT_USER_ITEMS_TABLE } from './constants';
import { createDynamoClient } from './dynamoKeyStore';
import { createGoogleThreeShareKeyService } from './googleCloud';
import { readInstanceRoleCredentials } from './instanceMetadata';
import { readMasterKey } from './masterKey';
import { requestAttestation } from './nsm';
import { readDatabaseURL } from './postgresDatabase';
import { createPostgresItemStore } from './postgresItemStore';

import type { ProviderName } from '@fiducy/providers';
import type { GoogleSettings, RegisteredApp, ThreeShareHandler } from './types';
import type { ThreeShareKeyService, ThreeShareOptions, VaultStores } from './types';

export function createThreeShareHandler({
  vault,
  appKeySecrets,
  controlPlaneToken,
  enclaveKeyPair,
  appDirectory,
  usageLedger,
  providerRegistry
}: ThreeShareOptions): ThreeShareHandler {
  return createEnclaveService({
    vault,
    enclaveKeyPair,
    providerRegistry,
    ticketKeys: createTicketKeySource(vault.records, vault.shareWrapper),
    appKeys: createAppKeyStore(vault.records, appKeySecrets),
    isDashboard: (headers) => isControlPlaneCall(headers, controlPlaneToken),
    authenticateApp: async (appSecret) => {
      const app = appSecret ? await appDirectory.findAppBySecret(appSecret) : null;
      return app && !app.isFrozen ? app.appID : null;
    },
    readApp: async (appID) => toThreeShareApp(await appDirectory.findApp(appID)),
    recordUsage: ({ appID, recordID, provider, usage }) =>
      usageLedger.recordUsage({
        appID,
        keyID: recordID,
        provider: provider as ProviderName,
        usage,
        recordedAt: new Date()
      })
  });
}

export async function createVaultFromEnvironment(
  windowOrigin: string,
  google: GoogleSettings | null
): Promise<Pick<ThreeShareOptions, 'vault' | 'appKeySecrets'>> {
  const keyService = google ? createGoogleThreeShareKeyService(google) : await selectKeyService();
  const { appKeySecrets } = keyService;
  const shareWrapper = createCachingShareWrapper(keyService.shareWrapper);
  return { vault: { ...selectVaultStores(), shareWrapper, windowOrigin }, appKeySecrets };
}

function selectVaultStores(): VaultStores {
  const recordsTable = process.env.FIDUCY_KEYS_TABLE;
  const vaultTable = process.env.FIDUCY_VAULT_TABLE;
  const databaseURL = readDatabaseURL();
  if (!recordsTable && !vaultTable && databaseURL) {
    const openStore = (tableName: string) => createPostgresItemStore({ databaseURL, tableName });
    return {
      records: openStore(POSTGRES_VAULT_RECORDS_TABLE),
      userItems: openStore(POSTGRES_VAULT_USER_ITEMS_TABLE)
    };
  }
  if (!recordsTable && !vaultTable) {
    return { records: createMemoryItemStore(), userItems: createMemoryItemStore() };
  }
  if (!recordsTable || !vaultTable || recordsTable === vaultTable) {
    throw new Error(
      'FIDUCY_WINDOW_ORIGIN needs FIDUCY_KEYS_TABLE and a separate FIDUCY_VAULT_TABLE'
    );
  }
  const client = createDynamoClient(readRegion());
  return {
    records: createDynamoItemStore(client, recordsTable),
    userItems: createDynamoItemStore(client, vaultTable)
  };
}

async function selectKeyService(): Promise<ThreeShareKeyService> {
  const keyID = process.env.FIDUCY_KMS_KEY_ID;
  if (!keyID) {
    const masterKey = readMasterKey();
    return {
      shareWrapper: createLocalShareWrapper(masterKey),
      appKeySecrets: createLocalSecretSource(masterKey, APP_KEY_CHECK_PURPOSE)
    };
  }
  const client = await createAttestedKMSClient({
    region: readRegion(),
    credentials: readInstanceRoleCredentials,
    attest: async (publicKey) => requestAttestation({ publicKey })
  });
  return {
    shareWrapper: createKMSShareWrapper(client, keyID),
    appKeySecrets: createKMSSecretSource(client, keyID, APP_KEY_CHECK_PURPOSE)
  };
}

function readRegion(): string {
  return process.env.AWS_REGION ?? 'us-east-1';
}

function toThreeShareApp(app: RegisteredApp | null): ThreeShareApp | null {
  if (!app || app.isFrozen) return null;
  return { name: app.name, allowedOrigins: app.allowedOrigins };
}
