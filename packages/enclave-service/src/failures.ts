import { GATEWAY_ERROR_HEADER } from '@fiducy/core';

import type { Answers, FailureCode } from './types.ts';

const FAILURES: Record<FailureCode, [status: number, message: string]> = {
  'app-key-changed': [409, 'The key of the app changed in the meantime. Start again'],
  'app-key-not-approved': [403, 'The owner must approve the key of the app in the dashboard first'],
  'app-key-not-proven': [403, 'The app server did not prove it holds this key'],
  'dashboard-not-recognized': [401, 'Only the dashboard can do this'],
  'app-not-recognized': [401, 'The app secret is not valid'],
  'call-failed': [500, 'Something went wrong. Nothing was kept'],
  'endpoint-not-allowed': [403, 'The rules of the app do not allow this endpoint'],
  'gateway-busy': [503, 'The gateway is busy. Try again'],
  'half-missing': [408, 'The other half of this call did not arrive in time'],
  'halves-mismatch': [403, 'The two halves do not name the same app, user and key'],
  'key-cannot-be-opened': [403, 'The three shares do not open this key'],
  'key-service-unavailable': [503, 'The key service did not answer. Try again'],
  malformed: [400, 'The message could not be read'],
  'message-too-large': [413, 'The message is too large'],
  'model-not-allowed': [403, 'The rules of the app do not allow this model'],
  'no-record': [404, 'This key was deleted or never finished connecting'],
  'origin-not-allowed': [403, 'The page is not on the list of the app'],
  'provider-error': [502, 'The provider answered with an error'],
  'provider-mismatch': [403, 'This key belongs to another provider'],
  'provider-unreachable': [502, 'The provider could not be reached'],
  'request-id-used': [409, 'This request ID was already used. Make a new one'],
  'send-one-prompt': [400, 'Exactly one half must carry the prompt'],
  'session-not-found': [401, 'The session has ended. Start a new one'],
  'ticket-expired': [401, 'The ticket has expired. Unlock again'],
  'ticket-invalid': [401, 'The ticket is not valid. Unlock again'],
  'ticket-revoked': [401, 'The ticket was revoked. Unlock again'],
  'unknown-enclave-key': [409, 'The enclave has a new key. Check it and seal again'],
  'unknown-provider': [400, 'This provider is not supported']
};

export function refuse(code: FailureCode): Response {
  const [status, message] = FAILURES[code];
  const headers = { [GATEWAY_ERROR_HEADER]: code };
  return Response.json({ data: null, message }, { status, headers });
}

export function refuseBoth(code: FailureCode): Answers {
  return { user: refuse(code), app: refuse(code) };
}
