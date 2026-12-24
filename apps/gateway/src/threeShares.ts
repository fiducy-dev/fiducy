import { decodeBase64URL } from '@fiducy/enclave-channel';
import { createEnclaveService, createTicketKeySource } from '@fiducy/enclave-service';
import type { RegisteredApp as ThreeShareApp } from '@fiducy/enclave-service';
import { createAttestedKMSClient, createCachingShareWrapper } from '@fiducy/fiducy-share';
import { createDynamoItemStore, createKMSShareWrapper } from '@fiducy/fiducy-share';
import { createLocalShareWrapper, createMemoryItemStore } from '@fiducy/fiducy-share';
import type { ShareWrapper, VaultDependencies } from '@fiducy/fiducy-share';

import { createDynamoClient } from './dynamoKeyStore';
import { readInstanceRoleCredentials } from './instanceMetadata';
import { readMasterKey } from './masterKey';
import { requestAttestation } from './nsm';

import type { ProviderName } from '@fiducy/providers';
import type { RegisteredApp, ThreeShareHandler, ThreeShareOptions } from './types';

export function createThreeShareHandler({
  vault,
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

export async function createVaultFromEnvironment(windowOrigin: string): Promise<VaultDependencies> {
  const shareWrapper = createCachingShareWrapper(await selectShareWrapper());
  const recordsTable = process.env.FIDUCY_KEYS_TABLE;
  const vaultTable = process.env.FIDUCY_VAULT_TABLE;
  if (!recordsTable && !vaultTable) {
    const [records, userItems] = [createMemoryItemStore(), createMemoryItemStore()];
    return { records, userItems, shareWrapper, windowOrigin };
  }
  if (!recordsTable || !vaultTable || recordsTable === vaultTable) {
    throw new Error(
      'FIDUCY_WINDOW_ORIGIN needs FIDUCY_KEYS_TABLE and a separate FIDUCY_VAULT_TABLE'
    );
  }
  const client = createDynamoClient(readRegion());
  const records = createDynamoItemStore(client, recordsTable);
  const userItems = createDynamoItemStore(client, vaultTable);
  return { records, userItems, shareWrapper, windowOrigin };
}

async function selectShareWrapper(): Promise<ShareWrapper> {
  const keyID = process.env.FIDUCY_KMS_KEY_ID;
  if (!keyID) return createLocalShareWrapper(readMasterKey());
  const client = await createAttestedKMSClient({
    region: readRegion(),
    credentials: readInstanceRoleCredentials,
    attest: async (publicKey) => requestAttestation({ publicKey })
  });
  return createKMSShareWrapper(client, keyID);
}

function readRegion(): string {
  return process.env.AWS_REGION ?? 'us-east-1';
}

function toThreeShareApp(app: RegisteredApp | null): ThreeShareApp | null {
  const publicKey = app?.sharePublicKey ? decodeBase64URL(app.sharePublicKey) : null;
  if (!app || app.isFrozen || !publicKey) return null;
  return { name: app.name, allowedOrigins: app.allowedOrigins, publicKey };
}
