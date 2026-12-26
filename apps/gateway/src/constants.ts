export const MAX_API_KEY_LENGTH = 512;
export const MAX_IMPORT_BATCH_SIZE = 100;
export const KEY_IMPORT_PATH = '/keys/import';
export const PROVIDER_ROUTE_PATTERN = /^\/(openai|anthropic|gemini|openrouter)(\/.*)$/;
export const KEY_ROUTE_PATTERN = /^\/keys\/([A-Za-z0-9_-]{22})$/;
export const APP_SECRET_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'];
export const KEY_HANDLE_HEADER = 'x-key-handle';
export const KEY_RECORD_HEADER = 'x-key-record';
export const APP_ID_QUERY_PARAMETER = 'appID';
export const MAX_RECORD_HEADER_LENGTH = 8192;
export const GATEWAY_APPS_PATH = '/api/gateway/apps';
export const GATEWAY_USAGE_PATH = '/api/gateway/usage';
export const GATEWAY_KEY_EVENTS_PATH = '/api/gateway/key-events';
export const MINIMUM_REFRESH_GAP_MILLISECONDS = 1000;
export const MAXIMUM_USAGE_BATCH_SIZE = 1000;
export const ATTESTATION_PATH = '/v1/attestation';
export const MAXIMUM_NONCE_LENGTH = 512;
export const GATEWAY_TOKEN_PURPOSE = 'gateway-token';
export const DATABASE_URL_PURPOSE = 'database-url';
export const APP_KEY_CHECK_PURPOSE = 'app-key-check';
export const ENCLAVE_PLACEHOLDER_CREDENTIALS = {
  accessKeyId: 'enclave-placeholder',
  secretAccessKey: 'enclave-placeholder'
};
export const IMDS_URL = 'http://169.254.169.254';
export const IMDS_TOKEN_PATH = '/latest/api/token';
export const IMDS_ROLE_PATH = '/latest/meta-data/iam/security-credentials/';
export const IMDS_TOKEN_TTL_SECONDS = 300;
export const BLOB_KEY_PREFIX = 'blob:';
export const BLOB_ATTRIBUTE = 'blob';
export const TLS_STATE_BLOB_NAME = 'tls-state';
export const TLS_STATE_SCOPE = 'tls-state';
export const TLS_STATE_PERSIST_INTERVAL_MILLISECONDS = 10000;
export const ACME_ACCOUNT_PATH_PATTERN = /^acme\/[^/]+\/users\/[^/]+\/[^/]+\.json$/;
export const SEALED_BLOB_KEY_LENGTH_BYTES = 2;
export const KEY_UPLOAD_BUCKET_CAPACITY = 10;
export const KEY_UPLOAD_REFILL_PER_SECOND = 10 / 60;
export const KEY_UPLOAD_MAXIMUM_TRACKED_CLIENTS = 10000;
export const SHARE_CACHE_TIME_TO_LIVE_MILLISECONDS = 300000;
export const SHARE_CACHE_MAXIMUM_ENTRIES = 10000;
export const POSTGRES_KEYS_TABLE = 'fiducy_sealed_records';
export const POSTGRES_VAULT_RECORDS_TABLE = 'fiducy_vault_records';
export const POSTGRES_VAULT_USER_ITEMS_TABLE = 'fiducy_vault_user_items';
export const POSTGRES_BLOBS_TABLE = 'fiducy_blobs';
export const POSTGRES_SPEND_TABLE = 'fiducy_spend_counters';
export const POSTGRES_SWEEP_INTERVAL_MILLISECONDS = 60 * 60 * 1000;
export const MOCK_PROVIDER_PATH_PREFIX = '/v1/';
export const SPEND_COUNTER_PREFIX = 'spend:';
export const SPEND_AMOUNT_ATTRIBUTE = 'spent';
export const SPEND_EXPIRY_ATTRIBUTE = 'expiresAt';
export const MICRODOLLARS_PER_DOLLAR = 1000000;
export const DAY_COUNTER_LIFETIME_SECONDS = 2 * 24 * 60 * 60;
export const MINUTE_COUNTER_LIFETIME_SECONDS = 2 * 60;
export const DEFAULT_MAXIMUM_OUTPUT_TOKENS = 32768;
export const SPEND_COUNTER_SWEEP_INTERVAL_MILLISECONDS = 60000;
export const ADD_SPEND_EXPRESSION = 'ADD #spent :amount SET #expiresAt = :expiresAt';
export const SPEND_CONDITION = 'attribute_not_exists(#spent) OR #spent <= :headroom';
export const SPEND_ATTRIBUTE_NAMES = {
  '#spent': SPEND_AMOUNT_ATTRIBUTE,
  '#expiresAt': SPEND_EXPIRY_ATTRIBUTE
};
export const UNPRICED_MODEL_MESSAGE =
  'Fiducy has no price for this model, so it is blocked while spend limits are on';
export const DAILY_KEY_LIMIT_MESSAGE = 'This key reached its daily spend limit';
export const DAILY_APP_LIMIT_MESSAGE = 'This app reached its daily spend limit';
export const MINUTE_APP_LIMIT_MESSAGE =
  'This app reached its spend limit for this minute. Try again shortly';
export const UNMETERED_METHODS = ['GET', 'HEAD'];
export const APP_REFRESH_PATH = '/apps/refresh';
export const FROZEN_APP_MESSAGE = 'This app is frozen. Its owner can unfreeze it in the dashboard';
export const IMDS_REGION_PATH = '/latest/meta-data/placement/region';
export const ENCLAVE_CONFIG_PCR_INDEX = 16;
export const ENCLAVE_CONFIG_FIELDS = [
  'controlPlaneURL',
  'gatewayTokenCiphertext',
  'keysTable',
  'kmsKeyID',
  'publicHost',
  'region'
] as const;
export const OPTIONAL_ENCLAVE_CONFIG_FIELDS = ['vaultTable', 'windowOrigin'] as const;
export const GOOGLE_CLOUD_NAME = 'google';
export const GOOGLE_CONFIG_METADATA_URL =
  'http://169.254.169.254/computeMetadata/v1/instance/attributes/fiducy-enclave-config';
export const GOOGLE_CONFIG_FIELDS = [
  'bootKey',
  'controlPlaneURL',
  'databaseURLCiphertext',
  'gatewayTokenCiphertext',
  'identityProvider',
  'publicHost',
  'shareKey'
] as const;
export const OPTIONAL_GOOGLE_CONFIG_FIELDS = ['windowOrigin'] as const;
export const NSM_DEVICE_PATH = '/dev/nsm';
export const NSM_IOCTL_REQUEST = 0xc0200a00;
export const NSM_RESPONSE_MAXIMUM_BYTES = 0x3000;
export const PCR_LENGTH_BYTES = 48;
