import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createEnclaveKeySource, encodeBase64URL, generateRandomBytes, postSealed } from '../src';

let gateway: Server;
let gatewayURL: string;
let dropsLeft: number;
let receivedBodies: string[];

beforeEach(async () => {
  dropsLeft = 1;
  receivedBodies = [];
  const publicKey = encodeBase64URL(generateRandomBytes(32));
  gateway = createServer((request, response) => {
    if (request.method === 'GET') {
      response.end(JSON.stringify({ data: { publicKey } }));
      return;
    }
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      receivedBodies.push(body);
      dropsLeft -= 1;
      if (dropsLeft >= 0) request.socket.destroy();
      else response.end('answered');
    });
  });
  await new Promise<void>((resolve) => gateway.listen(0, resolve));
  gatewayURL = `http://localhost:${(gateway.address() as AddressInfo).port}`;
});
afterEach(() => {
  gateway.closeAllConnections();
  gateway.close();
});

function post(signal?: AbortSignal) {
  return postSealed({
    gatewayURL,
    enclaveKeys: createEnclaveKeySource({ gatewayURL }),
    route: '/half',
    headers: {},
    signal,
    seal: async () => new TextEncoder().encode('sealed')
  });
}

describe('sending a sealed message', () => {
  it('sends it again once when the connection was dropped', async () => {
    expect(await (await post()).text()).toBe('answered');
    expect(receivedBodies).toEqual(['sealed', 'sealed']);
  });

  it('gives up when the connection drops twice', async () => {
    dropsLeft = 2;
    await expect(post()).rejects.toThrow();
    expect(receivedBodies.length).toBe(2);
  });

  it('does not send again after the caller stopped waiting', async () => {
    await expect(post(AbortSignal.abort())).rejects.toThrow();
    expect(receivedBodies.length).toBe(0);
  });
});
