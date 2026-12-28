import { acceptHandle, createProviderFetch, generateShareSecret } from '@fiducy/app-share';
import { loadAppKeyring, rotateStoredShare } from '@fiducy/app-share';
import { createEnclaveKeySource, encodeText } from '@fiducy/enclave-channel';

import { verifyGatewayWithRoot } from '../../../core/src/attestation/gateway.ts';
import { createWindowHeaders, renderWindowHTML } from '../../src';
import { PAGE_ORIGIN, PAGE_PORT, USER, WINDOW_ORIGIN, WINDOW_PORT } from './settings.ts';
import type { LiveSettings } from './settings.ts';

const PAGE = `<!doctype html><button id="connect">Connect</button><button id="unlock">Unlock</button>
<script type="module" src="/page.js"></script>`;

async function bundle(file: string, define: Record<string, string>) {
  const values = Object.entries(define).map(([name, value]) => [name, JSON.stringify(value)]);
  const built = await Bun.build({
    entrypoints: [`${import.meta.dir}/${file}`],
    target: 'browser',
    conditions: ['bun'],
    define: Object.fromEntries(values)
  });
  return (await built.outputs[0]?.text()) ?? '';
}

function serve(html: string, script: string, headers: Record<string, string> = {}) {
  return (request: Request) => {
    const isScript = new URL(request.url).pathname === '/page.js';
    const type = isScript ? 'text/javascript' : 'text/html';
    return new Response(isScript ? script : html, {
      headers: { ...headers, 'content-type': type }
    });
  };
}

function createPrompt() {
  const body = { model: 'gpt-5', messages: [{ role: 'user', content: 'Private question' }] };
  return {
    target: '/openai/v1/chat/completions',
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: encodeText(JSON.stringify(body))
    }
  };
}

export async function startLiveApp(settings: LiveSettings) {
  const { gatewayURL, appSecret, enclavePCR0, enclavePCR16, testRoot } = settings;
  const configuration = { gatewayURL, enclavePCR0, enclavePCR16 };
  const define = {
    WINDOW_URL: WINDOW_ORIGIN,
    GATEWAY_URL: gatewayURL,
    ENCLAVE_PCR0: enclavePCR0,
    ENCLAVE_PCR16: enclavePCR16,
    TEST_ROOT: testRoot
  };
  const headers = await createWindowHeaders({ gatewayURL });
  const windowHTML = renderWindowHTML(configuration, '/page.js');
  const windowScript = await bundle('windowEntry.ts', { TEST_ROOT: testRoot });
  const windowServer = Bun.serve({
    port: WINDOW_PORT,
    fetch: serve(windowHTML, windowScript, headers)
  });
  const pageAnswer = serve(PAGE, await bundle('page.ts', define));

  let shareSecret = generateShareSecret();
  let keyring = await loadAppKeyring(shareSecret);
  let storedShare = '';
  let user = USER;
  const received: string[] = [];
  const enclaveKeys = createEnclaveKeySource({
    ...configuration,
    ...(testRoot && {
      verifyAttestation: (input: Parameters<typeof verifyGatewayWithRoot>[0]) =>
        verifyGatewayWithRoot(input, testRoot)
    })
  });

  function requestSession(recordID: string | null) {
    return fetch(`${gatewayURL}/sessions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${appSecret}` },
      body: JSON.stringify({ userID: user.userID, recordID, pageOrigin: PAGE_ORIGIN })
    });
  }

  function createAppInput(requestID: string) {
    const app = { gatewayURL, enclaveKeys, appSecret, keyring, storedShare };
    return { ...app, user, requestID, rules: {} };
  }

  async function answer(pathname: string, input: Record<string, string | null>) {
    if (pathname === '/session') {
      const response = await requestSession(input.recordID ?? null);
      return (await response.json()).data?.sessionID ?? '';
    }
    if (pathname === '/handle') {
      const accepted = await acceptHandle(keyring, input.handle ?? '', user);
      if (!accepted.ok) throw new Error(accepted.error);
      storedShare = accepted.value.storedShare;
      return 'saved';
    }
    const { target, init } = createPrompt();
    const providerFetch = createProviderFetch(createAppInput(input.requestID ?? ''));
    const startedAt = performance.now();
    const response = await providerFetch(`${gatewayURL}${target}`, init);
    const text = await response.text();
    const milliseconds = performance.now() - startedAt;
    const error = response.headers.get('x-fiducy-error');
    return JSON.stringify({ text, error, milliseconds });
  }

  const pageServer = Bun.serve({
    port: PAGE_PORT,
    idleTimeout: 60,
    fetch: async (request) => {
      if (request.method !== 'POST') return pageAnswer(request);
      const body = await request.text();
      received.push(body);
      return new Response(await answer(new URL(request.url).pathname, JSON.parse(body)));
    }
  });

  return {
    connection: { gatewayURL, enclaveKeys },
    createAppInput,
    received,
    requestSession,
    readKeyring: () => keyring,
    changeUser: (userID: string) => {
      user = { ...USER, userID };
    },
    changeShareSecret: async () => {
      const newSecret = generateShareSecret();
      keyring = await loadAppKeyring(newSecret, [shareSecret]);
      const rotated = await rotateStoredShare(keyring, storedShare, user);
      if (!rotated.ok) throw new Error(rotated.error);
      storedShare = rotated.value;
      shareSecret = newSecret;
    },
    forgetOldSecret: async () => {
      keyring = await loadAppKeyring(shareSecret);
    },
    stop: () => Promise.all([windowServer.stop(true), pageServer.stop(true)])
  };
}
