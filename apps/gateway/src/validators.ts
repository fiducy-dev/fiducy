import { SEALED_RECORD_FIELDS, fail, succeed } from '@fiducy/core';
import { PROVIDER_LABELS, isProviderName } from '@fiducy/providers';

import { MAX_API_KEY_LENGTH, MAX_IMPORT_BATCH_SIZE, MAX_RECORD_HEADER_LENGTH } from './constants';
import { describeFailure } from './responses';

import type { SealedRecord } from '@fiducy/core';
import type { ProviderName } from '@fiducy/providers';
import type { GatewayResult, ImportKeysBody, StoreKeyBody } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonEmptyString(value: unknown, maximumLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximumLength;
}

export function parseProvider(value: unknown): GatewayResult<ProviderName | null> {
  if (value === undefined || value === null) return succeed(null);
  if (typeof value === 'string' && isProviderName(value)) return succeed(value);
  const providerNames = Object.keys(PROVIDER_LABELS).join(', ');
  return fail(describeFailure(400, `provider must be one of: ${providerNames}`));
}

export function validateStoreKeyBody(body: unknown): GatewayResult<StoreKeyBody> {
  if (!isRecord(body)) return fail(describeFailure(400, 'Send a JSON body with appID and apiKey'));
  if (!isNonEmptyString(body.appID, 64)) return fail(describeFailure(400, 'appID is required'));
  if (!isNonEmptyString(body.apiKey, MAX_API_KEY_LENGTH)) {
    return fail(
      describeFailure(400, `apiKey is required and must be under ${MAX_API_KEY_LENGTH} characters`)
    );
  }
  const provider = parseProvider(body.provider);
  if (!provider.ok) return provider;
  return succeed({ appID: body.appID, apiKey: body.apiKey.trim(), provider: provider.value });
}

export function validateImportKeysBody(body: unknown): GatewayResult<ImportKeysBody> {
  const apiKeys = isRecord(body) ? body.apiKeys : undefined;
  if (!Array.isArray(apiKeys) || apiKeys.length === 0 || apiKeys.length > MAX_IMPORT_BATCH_SIZE) {
    return fail(
      describeFailure(400, `Send apiKeys as a list of 1 to ${MAX_IMPORT_BATCH_SIZE} keys`)
    );
  }
  if (!apiKeys.every((apiKey) => isNonEmptyString(apiKey, MAX_API_KEY_LENGTH))) {
    return fail(
      describeFailure(
        400,
        `Each apiKey must be a non-empty string under ${MAX_API_KEY_LENGTH} characters`
      )
    );
  }
  return succeed({ apiKeys: apiKeys.map((apiKey: string) => apiKey.trim()) });
}

export async function readJSONBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
export function parseRecordHeader(header: string): GatewayResult<SealedRecord> {
  const malformed = fail(describeFailure(400, 'The key record header is malformed'));
  if (header.length > MAX_RECORD_HEADER_LENGTH || !BASE64URL_PATTERN.test(header)) return malformed;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (!isRecord(parsed)) return malformed;
    const fieldsAreValid = SEALED_RECORD_FIELDS.every((field) =>
      isNonEmptyString(parsed[field], 4096)
    );
    if (!fieldsAreValid) return malformed;
    return succeed(parsed as unknown as SealedRecord);
  } catch {
    return malformed;
  }
}
