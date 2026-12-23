import { openAppHalf } from '@fiducy/app-share/enclave';
import { openRecord } from '@fiducy/fiducy-share';
import { buildUpstreamRequest, relayResponse } from '@fiducy/providers';
import type { ProviderName } from '@fiducy/providers';

import { refuse, refuseBoth } from './failures.ts';
import { applyRules } from './rules.ts';
import { isTicketRevoked } from './ticket.ts';
import type { Answers, CallToMake, EnclaveDependencies, Halves, Side } from './types.ts';

const PROVIDER_TARGET_PATTERN = /^\/([a-z]+)(\/.*)$/;

export async function answerCall(
  dependencies: EnclaveDependencies,
  requestID: string,
  { user, app }: Halves
): Promise<Answers> {
  if (!user.ok) return refuseBoth(user.error);
  const { ticket, call: userCall } = user.value;
  const { userShare, appID, userID, recordID } = ticket;
  const context = { appID, userID, recordID };
  try {
    if (await isTicketRevoked(dependencies.vault.records, ticket)) {
      return refuseBoth('ticket-revoked');
    }
    if (app.appID !== appID) return refuseBoth('halves-mismatch');
    const { enclaveKeyPair } = dependencies;
    const appHalf = await openAppHalf(enclaveKeyPair, app.sealed, context, requestID);
    if (!appHalf.ok) {
      const isMismatch = appHalf.error === 'wrong_key_or_tampered';
      return refuseBoth(isMismatch ? 'halves-mismatch' : 'malformed');
    }
    const { appShare, rules, call: appCall } = appHalf.value;
    const shares = { appShare, userShare };
    const call = userCall ?? appCall;
    if (!call || (userCall && appCall)) {
      appShare.fill(0);
      return refuseBoth('send-one-prompt');
    }
    const promptSide: Side = userCall ? 'user' : 'app';
    return await callProvider(dependencies, { context, call, rules, shares }, promptSide);
  } finally {
    userShare.fill(0);
  }
}

async function callProvider(
  { vault, providerRegistry, recordUsage }: EnclaveDependencies,
  { context, call, rules, shares }: CallToMake,
  promptSide: Side
): Promise<Answers> {
  const opened = await openRecord(vault, context, shares);
  if (!opened.ok) {
    if (opened.error === 'no_record') return refuseBoth('no-record');
    const isUnavailable = opened.error === 'kms_unavailable';
    return refuseBoth(isUnavailable ? 'key-service-unavailable' : 'key-cannot-be-opened');
  }
  const { apiKey } = opened.value;
  const provider = opened.value.provider as ProviderName;
  const [, targetProvider, path] = PROVIDER_TARGET_PATTERN.exec(call.target) ?? [];
  if (targetProvider !== provider || !path) return refuseBoth('provider-mismatch');

  const body = applyRules(provider, path, call, rules);
  if (!body.ok) return refuseBoth(body.error);
  const upstreamRequest = buildUpstreamRequest({
    provider: providerRegistry[provider],
    path,
    method: call.method,
    headers: new Headers(call.headers),
    body: body.value ? new Response(body.value).body : null,
    apiKey
  });
  if (!upstreamRequest.ok) return refuseBoth('endpoint-not-allowed');

  const upstreamResponse = await fetchProvider(upstreamRequest.value);
  if (!upstreamResponse) return refuseBoth('provider-unreachable');
  const answer = await relayResponse({
    upstreamResponse,
    apiKey,
    onUsage: (usage) => {
      recordUsage({ ...context, provider, usage }).catch(() => {
        console.error('Could not record the usage of a call');
      });
    }
  });
  const otherAnswer = answer.ok ? confirmCall() : refuse('provider-error');
  return promptSide === 'user'
    ? { user: answer, app: otherAnswer }
    : { user: otherAnswer, app: answer };
}

async function fetchProvider(request: Request): Promise<Response | null> {
  try {
    return await fetch(request, { redirect: 'error' });
  } catch {
    return null;
  }
}

function confirmCall(): Response {
  return Response.json({ data: null, message: 'The provider is answering the other half' });
}
