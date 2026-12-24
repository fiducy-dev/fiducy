import { createEnclaveKeySource } from '@fiducy/enclave-channel';

import { createRequestID, openFiducyWindow, readTicket, sendUserHalf } from '../src/page.ts';
import type { PageResult } from '../src/page.ts';

declare const WINDOW_URL: string;
declare const GATEWAY_URL: string;

declare global {
  interface Window {
    results: PageResult[];
    ask: (recordID: string) => Promise<{ page: string; server: string }>;
  }
}

async function post(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  return response.text();
}

async function open(recordID: string | null) {
  const startSession = () => post('/session', { recordID });
  const result = await openFiducyWindow({ windowURL: WINDOW_URL, startSession });
  if (result.ok && result.value.handle) await post('/handle', { handle: result.value.handle });
  window.results.push(result);
}

window.results = [];
document.querySelector('#connect')?.addEventListener('click', () => open(null));
document.querySelector('#unlock')?.addEventListener('click', () => {
  const [first] = window.results;
  if (first?.ok) open(first.value.recordID);
});

window.ask = async (recordID) => {
  const saved = await readTicket(recordID);
  const requestID = createRequestID();
  const enclaveKeys = createEnclaveKeySource({ gatewayURL: GATEWAY_URL });
  const [page, server] = await Promise.all([
    sendUserHalf(
      { gatewayURL: GATEWAY_URL, enclaveKeys },
      { ticket: saved?.ticket ?? '', requestID, call: null }
    ),
    post('/ask', { requestID })
  ]);
  return { page: String(page.status), server };
};
