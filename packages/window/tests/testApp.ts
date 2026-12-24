import { createProviderFetch } from '@fiducy/app-share';

import { USER, createPrompt, startTestService } from '../../enclave-service/tests/testService.ts';
import { createWindowHeaders, renderWindowHTML } from '../src';

const APP_PAGE = `<!doctype html><button id="connect">Connect</button><button id="unlock">Unlock</button>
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

function answerPage(
  pathname: string,
  page: string,
  script: string,
  headers: Record<string, string> = {}
) {
  const isScript = pathname === '/page.js';
  const type = isScript ? 'text/javascript' : 'text/html';
  return new Response(isScript ? script : page, { headers: { ...headers, 'content-type': type } });
}

export async function startTestApp() {
  const service = await startTestService(3000);
  const { gatewayURL, enclavePCR0, enclavePCR16, rootFingerprint } = service.pageInput;
  const windowScript = await bundle('windowEntry.ts', { TEST_ROOT: rootFingerprint });
  const configuration = { gatewayURL, enclavePCR0, enclavePCR16 };
  const windowHeaders = await createWindowHeaders({ gatewayURL });
  const windowServer = Bun.serve({
    port: 0,
    fetch: (request) => {
      const html = renderWindowHTML(configuration, '/page.js');
      return answerPage(new URL(request.url).pathname, html, windowScript, windowHeaders);
    }
  });
  const windowURL = `http://localhost:${windowServer.port}`;
  service.vault.windowOrigin = windowURL;

  const pageScript = await bundle('appPage.ts', { WINDOW_URL: windowURL, GATEWAY_URL: gatewayURL });
  const received: string[] = [];
  let storedShare = '';

  async function answerApp(pathname: string, input: Record<string, string | null>) {
    if (pathname === '/session') {
      const { recordID = null } = input;
      const session = { userID: USER.userID, recordID, pageOrigin: appURL };
      const response = await service.requestSession(session);
      return (await response.json()).data?.sessionID ?? '';
    }
    if (pathname === '/handle') {
      const accepted = await service.acceptHandle(input.handle ?? '');
      if (!accepted.ok) throw new Error(accepted.error);
      storedShare = accepted.value.storedShare;
      return 'saved';
    }
    const { target, ...prompt } = createPrompt();
    const providerFetch = createProviderFetch(
      service.createAppInput(storedShare, input.requestID ?? '')
    );
    return (await providerFetch(`${gatewayURL}${target}`, prompt)).text();
  }

  const appServer = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (request.method !== 'POST') return answerPage(pathname, APP_PAGE, pageScript);
      const body = await request.text();
      received.push(body);
      return new Response(await answerApp(pathname, JSON.parse(body)));
    }
  });
  const appURL = `http://localhost:${appServer.port}`;
  service.allowedOrigins.push(appURL);

  return {
    appURL,
    configuration,
    received,
    service,
    windowURL,
    stop: async () => {
      await Promise.all([windowServer.stop(true), appServer.stop(true), service.stop()]);
    }
  };
}
