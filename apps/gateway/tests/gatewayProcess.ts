import { resolve } from 'node:path';

import type { AppRegistration } from '../src/types';

const GATEWAY_DIRECTORY = resolve(import.meta.dir, '..');
const LISTENING_PATTERN = /Gateway listening on (http:\/\/\S+?)\/? /;
const STARTUP_ATTEMPTS = 200;

async function collectText(stream: ReadableStream<Uint8Array>, chunks: string[]) {
  const decoder = new TextDecoder();
  for await (const chunk of stream) chunks.push(decoder.decode(chunk, { stream: true }));
}

async function waitForGatewayURL(output: string[], exitCode: () => number | null) {
  for (let attempt = 0; attempt < STARTUP_ATTEMPTS; attempt += 1) {
    const gatewayURL = LISTENING_PATTERN.exec(output.join(''))?.[1];
    if (gatewayURL) return gatewayURL;
    if (exitCode() !== null) break;
    await Bun.sleep(25);
  }
  throw new Error(`The gateway process did not start: ${output.join('')}`);
}

export async function startGatewayProcess(apps: AppRegistration[], providerURL: string) {
  const masterKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const child = Bun.spawn([process.execPath, 'src/server.ts'], {
    cwd: GATEWAY_DIRECTORY,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: '0',
      FIDUCY_MASTER_KEY: masterKey,
      FIDUCY_APPS_JSON: JSON.stringify(apps),
      FIDUCY_MOCK_PROVIDERS: 'true',
      FIDUCY_GATEWAY_PUBLIC_URL: providerURL
    },
    stdout: 'pipe',
    stderr: 'pipe'
  });
  const output: string[] = [];
  const collectors = [collectText(child.stdout, output), collectText(child.stderr, output)];
  const gatewayURL = await waitForGatewayURL(output, () => child.exitCode);

  const stop = async () => {
    child.kill();
    await child.exited;
    await Promise.all(collectors);
    return output.join('');
  };

  return { gatewayURL, stop };
}
