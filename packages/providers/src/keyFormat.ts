import { ENVIRONMENT_LINE_PATTERN, KEY_PREFIX_OWNERS, PROVIDER_LABELS } from './constants.ts';
import { QUOTE_PATTERN, UNSENDABLE_CHARACTER_PATTERN, WHITESPACE_PATTERN } from './constants.ts';

import type { ProviderName } from './types.ts';

export function isProviderName(value: string): value is ProviderName {
  return Object.hasOwn(PROVIDER_LABELS, value);
}

function findForeignOwner(providerName: ProviderName, apiKey: string): ProviderName | null {
  const owner = KEY_PREFIX_OWNERS.find(([prefix]) => apiKey.startsWith(prefix))?.[1];
  return owner && owner !== providerName ? owner : null;
}

function describeOwner(owner: ProviderName): string {
  const label = PROVIDER_LABELS[owner];
  return /^[AEIOU]/.test(label) ? `an ${label}` : `a ${label}`;
}

export function findKeyFormatProblem(providerName: ProviderName, apiKey: string): string | null {
  const label = PROVIDER_LABELS[providerName];
  if (ENVIRONMENT_LINE_PATTERN.test(apiKey)) {
    return 'This is a whole NAME=value line. Paste only the key after the =.';
  }
  if (QUOTE_PATTERN.test(apiKey)) return 'Remove the quotes around the key.';
  if (WHITESPACE_PATTERN.test(apiKey)) {
    return 'The key has a space or line break in it. Copy it again in one piece.';
  }
  if (UNSENDABLE_CHARACTER_PATTERN.test(apiKey)) {
    return 'The key has a hidden or special character in it. Copy it again from the provider.';
  }
  const owner = findForeignOwner(providerName, apiKey);
  if (owner) return `This looks like ${describeOwner(owner)} key. Paste your ${label} key.`;
  return null;
}
