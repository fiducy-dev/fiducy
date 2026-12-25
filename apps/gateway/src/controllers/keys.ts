import { sealSecret } from '@fiducy/core';
import { PROVIDER_LABELS, checkKeyWithProvider, findKeyFormatProblem } from '@fiducy/providers';

import { authenticateApp, identifyRevokeCaller, refuseFrozenApp } from '../authentication';
import { respondWith, respondWithFailure, respondWithRateLimit } from '../responses';
import { identifyClient } from '../tokenBucketRateLimiter';
import { readJSONBody, validateImportKeysBody, validateStoreKeyBody } from '../validators';

import type { ProviderName } from '@fiducy/providers';

import type { CheckedKey, GatewayDependencies, KeySource } from '../types';
import type { RegisteredApp, SealedKey } from '../types';

function isFromForeignOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  const gatewayHost = request.headers.get('host') ?? new URL(request.url).host;
  return URL.parse(origin)?.host !== gatewayHost;
}

async function sealAndStore(
  app: RegisteredApp,
  apiKey: string,
  source: KeySource,
  dependencies: GatewayDependencies
): Promise<SealedKey> {
  const { handle, record } = await sealSecret({
    appID: app.appID,
    apiKey,
    keyWrapper: dependencies.keyWrapper
  });
  if (app.recordStorage !== 'app') await dependencies.keyStore.saveRecord(record);
  await dependencies.keyEvents?.report({
    type: 'saved',
    appID: app.appID,
    keyID: record.keyID,
    source
  });
  return app.recordStorage === 'app' ? { handle, record } : { handle };
}

export async function storeKey(request: Request, dependencies: GatewayDependencies) {
  const rateLimit = dependencies.rateLimiter?.consumeToken(identifyClient(request));
  if (rateLimit?.isAllowed === false) return respondWithRateLimit(rateLimit.retryAfterSeconds);
  if (isFromForeignOrigin(request))
    return respondWith(403, null, 'Keys can only be added through the key widget');
  const body = validateStoreKeyBody(await readJSONBody(request));
  if (!body.ok) return respondWithFailure(body.error);
  const app = await dependencies.appDirectory.findApp(body.value.appID);
  if (!app) return respondWith(404, null, 'No app is registered with this appID');
  // active: ok when the app is not frozen
  const active = refuseFrozenApp(app);
  if (!active.ok) return respondWithFailure(active.error);

  const { apiKey, provider } = body.value;
  if (!provider || dependencies.mockProviders) return sealWidgetKey(app, apiKey, dependencies);
  const formatProblem = findKeyFormatProblem(provider, apiKey);
  if (formatProblem) return respondWith(400, null, formatProblem);
  const keyCheck = await checkKeyWithProvider(dependencies.providerRegistry[provider], apiKey);
  if (keyCheck === 'refused') return respondWith(400, null, describeRefusal(provider));
  if (keyCheck === 'unconfirmed')
    console.error(`${PROVIDER_LABELS[provider]} did not confirm a key`);
  return sealWidgetKey(app, apiKey, dependencies, { provider, keyCheck });
}

function describeRefusal(provider: ProviderName): string {
  return `${PROVIDER_LABELS[provider]} says this key is not valid. Copy the whole key again, or make a new one.`;
}

function describeKeyCheck({ provider, keyCheck }: CheckedKey): string {
  const label = PROVIDER_LABELS[provider];
  if (keyCheck === 'accepted') return `${label} accepted the key`;
  return `${label} did not confirm the key. If a chat fails, paste the key again`;
}

async function sealWidgetKey(
  app: RegisteredApp,
  apiKey: string,
  dependencies: GatewayDependencies,
  checkedKey?: CheckedKey
) {
  const sealed = await sealAndStore(app, apiKey, 'widget', dependencies);
  if (checkedKey) {
    const data = { ...sealed, keyCheck: checkedKey.keyCheck };
    return respondWith(201, data, describeKeyCheck(checkedKey));
  }
  if (sealed.record) {
    return respondWith(201, sealed, 'Key sealed. Store the handle and the record');
  }
  return respondWith(201, sealed, 'Key stored. Save the handle, not the key');
}

export async function importKeys(request: Request, dependencies: GatewayDependencies) {
  if (request.headers.has('origin'))
    return respondWith(403, null, 'Import keys from your server, not from a browser');
  const app = await authenticateApp(dependencies.appDirectory, request.headers);
  if (!app.ok) return respondWithFailure(app.error);
  // active: ok when the app is not frozen
  const active = refuseFrozenApp(app.value);
  if (!active.ok) return respondWithFailure(active.error);
  if (!app.value.allowKeyImport) {
    return respondWith(403, null, 'Key import is off for this app. Turn it on in the dashboard');
  }
  const body = validateImportKeysBody(await readJSONBody(request));
  if (!body.ok) return respondWithFailure(body.error);

  const keys: SealedKey[] = [];
  for (const apiKey of body.value.apiKeys) {
    keys.push(await sealAndStore(app.value, apiKey, 'import', dependencies));
  }
  return respondWith(201, { keys }, `Imported ${keys.length} keys. Save each handle`);
}

export async function revokeKey(
  request: Request,
  keyID: string,
  dependencies: GatewayDependencies
) {
  const caller = await identifyRevokeCaller(
    request,
    dependencies.appDirectory,
    dependencies.controlPlaneToken
  );
  if (!caller.ok) return respondWithFailure(caller.error);
  const app = await dependencies.appDirectory.findApp(caller.value.appID);
  if (!app) return respondWith(404, null, 'No app is registered with this appID');
  if (app.recordStorage === 'app') {
    return respondWith(409, null, 'This app stores its own records. Delete the record to revoke');
  }
  const record = await dependencies.keyStore.findRecord(keyID);
  if (record?.appID !== app.appID) return respondWith(404, null, 'No key found with this ID');

  await dependencies.keyStore.deleteRecord(keyID);
  if (!caller.value.isControlPlane) {
    await dependencies.keyEvents?.report({ type: 'revoked', appID: app.appID, keyID });
  }
  return respondWith(200, { keyID }, 'Key revoked');
}
