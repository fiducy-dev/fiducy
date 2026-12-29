import { createAppKeyStore, createEnclaveService } from '@fiducy/enclave-service';
import { createSignedItemStore, createTicketKeySource } from '@fiducy/enclave-service';
import type { RegisteredApp as ThreeShareApp } from '@fiducy/enclave-service';
import { createAttestedKMSClient, createCachingShareWrapper } from '@fiducy/fiducy-share';
import { createDynamoItemStore, createKMSSecretSource } from '@fiducy/fiducy-share';
import { createKMSShareWrapper, createLocalSecretSource } from '@fiducy/fiducy-share';
import { createLocalShareWrapper, createMemoryItemStore } from '@fiducy/fiducy-share';
import type { SecretSource, ShareWrapper } from '@fiducy/fiducy-share';

import { isControlPlaneCall } from './authentication';
import { APP_KEY_CHECK_PURPOSE, TICKET_KEY_PURPOSE } from './constants';
import { createDynamoClient } from './dynamoKeyStore';
import { readInstanceRoleCredentials } from './instanceMetadata';
import { readMasterKey } from './masterKey';
import { requestAttestation } from './nsm';

import type { ProviderName } from '@fiducy/providers';
import type { RegisteredApp, ThreeShareHandler, ThreeShareOptions } from './types';

export function createThreeShareHandler({
  vault: { records: storedRecords, userItems: storedUserItems, ...vaultOptions },
  appKeySecrets,
  ticketKeySecrets,
  controlPlaneToken,
  enclaveKeyPair,
  appDirectory,
  usageLedger,
  providerRegistry
}: ThreeShareOptions): ThreeShareHandler {
  const appKeys = createAppKeyStore(storedRecords, appKeySecrets);
  const records = createSignedItemStore(storedRecords, appKeys.tamperCheck);
  const userItems = createSignedItemStore(storedUserItems, appKeys.tamperCheck);
  return createEnclaveService({
    vault: { ...vaultOptions, records, userItems },
    enclaveKeyPair,
    providerRegistry,
    ticketKeys: createTicketKeySource(records, ticketKeySecrets),
    appKeys,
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
  windowOrigin: string
): Promise<Pick<ThreeShareOptions, 'vault' | 'appKeySecrets' | 'ticketKeySecrets'>> {
  const { shareWrapper: directWrapper, ...secrets } = await selectKeyService();
  const shareWrapper = createCachingShareWrapper(directWrapper);
  const recordsTable = process.env.FIDUCY_KEYS_TABLE;
  const vaultTable = process.env.FIDUCY_VAULT_TABLE;
  if (!recordsTable && !vaultTable) {
    const [records, userItems] = [createMemoryItemStore(), createMemoryItemStore()];
    return { vault: { records, userItems, shareWrapper, windowOrigin }, ...secrets };
  }
  if (!recordsTable || !vaultTable || recordsTable === vaultTable) {
    throw new Error(
      'FIDUCY_WINDOW_ORIGIN needs FIDUCY_KEYS_TABLE and a separate FIDUCY_VAULT_TABLE'
    );
  }
  const client = createDynamoClient(readRegion());
  const records = createDynamoItemStore(client, recordsTable);
  const userItems = createDynamoItemStore(client, vaultTable);
  return { vault: { records, userItems, shareWrapper, windowOrigin }, ...secrets };
}

async function selectKeyService(): Promise<{
  shareWrapper: ShareWrapper;
  appKeySecrets: SecretSource;
  ticketKeySecrets: SecretSource;
}> {
  const keyID = process.env.FIDUCY_KMS_KEY_ID;
  if (!keyID) {
    const masterKey = readMasterKey();
    return {
      shareWrapper: createLocalShareWrapper(masterKey),
      appKeySecrets: createLocalSecretSource(masterKey, APP_KEY_CHECK_PURPOSE),
      ticketKeySecrets: createLocalSecretSource(masterKey, TICKET_KEY_PURPOSE)
    };
  }
  const client = await createAttestedKMSClient({
    region: readRegion(),
    credentials: readInstanceRoleCredentials,
    attest: async (publicKey) => requestAttestation({ publicKey })
  });
  return {
    shareWrapper: createKMSShareWrapper(client, keyID),
    appKeySecrets: createKMSSecretSource(client, keyID, APP_KEY_CHECK_PURPOSE),
    ticketKeySecrets: createKMSSecretSource(client, keyID, TICKET_KEY_PURPOSE)
  };
}

function readRegion(): string {
  return process.env.AWS_REGION ?? 'us-east-1';
}

function toThreeShareApp(app: RegisteredApp | null): ThreeShareApp | null {
  if (!app || app.isFrozen) return null;
  return { name: app.name, allowedOrigins: app.allowedOrigins };
}
