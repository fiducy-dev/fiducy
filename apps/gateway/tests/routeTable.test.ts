import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';

import { parseHandle } from '@fiducy/core';
import { SAMPLE_API_KEY } from '@fiducy/testing';
import { APP_REFRESH_PATH, KEY_IMPORT_PATH } from '../src/constants';
import { respondWith } from '../src/responses';
import { WIDGET_FONT_PATH } from '../src/widget/font';
import { startGatewayHarness } from './harness';

import type { ProviderName } from '@fiducy/providers';
import type { AppRegistration } from '../src/types';
import type { GatewayRoute } from './types';

const ROUTE_NOT_FOUND_BODY = await respondWith(404, null, 'Route not found').text();
const PROBED_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const PATTERN_ROUTE_NAMES = ['KEY_ROUTE_PATTERN', 'PROVIDER_ROUTE_PATTERN'];
const PATHNAME_READS_OUTSIDE_ROUTES = 1;
const REQUEST_URL_READS_IN_ROUTER = 1;

const GATEWAY_ROUTE_TABLE: GatewayRoute[] = [
  { method: 'GET', path: '/health', pathExpression: "'/health'" },
  { method: 'GET', path: '/attestation', pathExpression: "'/attestation'" },
  { method: 'GET', path: '/widget', pathExpression: "'/widget'" },
  { method: 'GET', path: WIDGET_FONT_PATH, pathExpression: 'WIDGET_FONT_PATH' },
  { method: 'POST', path: '/keys', pathExpression: "'/keys'" },
  { method: 'POST', path: KEY_IMPORT_PATH, pathExpression: 'KEY_IMPORT_PATH' },
  { method: 'POST', path: APP_REFRESH_PATH, pathExpression: 'APP_REFRESH_PATH' }
];

const PROVIDER_PAYLOAD_PATHS: Record<ProviderName, string> = {
  openai: '/openai/v1/messages',
  anthropic: '/anthropic/v1/messages',
  gemini: '/gemini/v1beta/models/gemini-2.0-flash:generateContent',
  openrouter: '/openrouter/api/v1/messages'
};

const PLAUSIBLE_EXTRA_PATHS = [
  '/',
  '/export',
  '/release',
  '/reveal',
  '/unseal',
  '/debug',
  '/keys/export',
  '/keys/reveal',
  '/keys/plaintext',
  '/admin/keys',
  '/v1/keys',
  '/attestation/keys',
  '/openai'
];

const probeApp: AppRegistration = {
  appID: 'app_routeprobe',
  name: 'Routeprobe',
  appSecret: 'app_sk_routeprobe_4Nd7Rt2Vm9Xq6Lb',
  monthlyRequestLimitPerKey: 500,
  allowedOrigins: []
};

let harness: Awaited<ReturnType<typeof startGatewayHarness>>;
let answeredRouteLabels: string[] = [];
let expectedRouteLabels: string[] = [];
let answeredResponses: string[] = [];

function describeRoute(method: string, path: string): string {
  return `${method} ${path}`;
}

function listProviderPaths(): string[] {
  return Object.entries(PROVIDER_PAYLOAD_PATHS).flatMap(([providerName, payloadPath]) => [
    payloadPath,
    `/${providerName}/`
  ]);
}

async function storeProbeKey(): Promise<{ handle: string; keyID: string }> {
  const stored = await harness.storeKey(probeApp.appID, SAMPLE_API_KEY);
  expect(stored.status).toBe(201);
  const parsed = parseHandle(stored.body.data.handle);
  if (!parsed.ok) throw new Error('The harness returned a handle the core library cannot read');
  return { handle: stored.body.data.handle, keyID: parsed.value.keyID };
}

async function askGateway(method: string, path: string, handle: string) {
  const sendsBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const response = await fetch(`${harness.gatewayURL}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${probeApp.appSecret}`,
      'x-key-handle': handle,
      'content-type': 'application/json'
    },
    body: sendsBody ? JSON.stringify({ model: 'gpt-4o-mini', messages: [] }) : undefined
  });
  const headerText = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
  return { status: response.status, headerText, body: await response.text() };
}

function hasRoute(method: string, status: number, body: string): boolean {
  if (status !== 404) return true;
  if (method === 'HEAD') return false;
  return body !== ROUTE_NOT_FOUND_BODY;
}

beforeAll(async () => {
  harness = await startGatewayHarness([probeApp]);
  const liveKey = await storeProbeKey();
  const revocableKey = await storeProbeKey();
  const providerPaths = listProviderPaths();
  const probedPaths = [
    ...GATEWAY_ROUTE_TABLE.map((route) => route.path),
    `/keys/${revocableKey.keyID}`,
    ...providerPaths,
    ...PLAUSIBLE_EXTRA_PATHS,
    `/keys/${liveKey.keyID}/plaintext`
  ];
  expectedRouteLabels = [
    ...GATEWAY_ROUTE_TABLE.map((route) => describeRoute(route.method, route.path)),
    describeRoute('DELETE', `/keys/${revocableKey.keyID}`),
    ...providerPaths.flatMap((path) => PROBED_METHODS.map((method) => describeRoute(method, path)))
  ].sort();
  const answered: string[] = [];
  const responses: string[] = [];
  for (const path of probedPaths) {
    for (const method of PROBED_METHODS) {
      const answer = await askGateway(method, path, liveKey.handle);
      responses.push(`${describeRoute(method, path)}\n${answer.headerText}\n${answer.body}`);
      if (hasRoute(method, answer.status, answer.body)) {
        answered.push(describeRoute(method, path));
      }
    }
  }
  answeredRouteLabels = answered.sort();
  answeredResponses = responses;
}, 60000);

afterAll(() => harness.stop());

describe('the routes the gateway answers on', () => {
  it('answers on the listed routes and on nothing else', () => {
    expect(answeredRouteLabels).toEqual(expectedRouteLabels);
  });

  it('hands back no plaintext key on any method of any path it was asked for', () => {
    expect(answeredResponses.filter((answer) => answer.includes(SAMPLE_API_KEY))).toEqual([]);
  });
});

describe('the routes the gateway builds', () => {
  const routerSource = readFileSync(new URL('../src/router.ts', import.meta.url), 'utf8');
  const comparedPathExpressions = [...routerSource.matchAll(/pathname\s*===\s*([^)\s]+)/g)].map(
    (match) => match[1]
  );
  const patternRouteNames = [...routerSource.matchAll(/([A-Z_]+)\.exec\(pathname\)/g)].map(
    (match) => match[1]
  );

  it('compares the path against the listed paths and no others', () => {
    expect(comparedPathExpressions).toEqual(
      GATEWAY_ROUTE_TABLE.map((route) => route.pathExpression)
    );
    expect(patternRouteNames).toEqual(PATTERN_ROUTE_NAMES);
  });

  it('reads the request target nowhere outside the listed routes', () => {
    const pathnameMentionCount = [...routerSource.matchAll(/pathname/g)].length;
    const requestURLMentionCount = [...routerSource.matchAll(/request\.url/g)].length;
    expect(pathnameMentionCount).toBe(
      PATHNAME_READS_OUTSIDE_ROUTES + GATEWAY_ROUTE_TABLE.length + PATTERN_ROUTE_NAMES.length
    );
    expect(requestURLMentionCount).toBe(REQUEST_URL_READS_IN_ROUTER);
  });
});
