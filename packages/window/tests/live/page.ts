import { createEnclaveKeySource } from '@fiducy/enclave-channel';

import { verifyGatewayWithRoot } from '../../../core/src/attestation/gateway.ts';
import { createRequestID, openFiducyWindow, readTicket, sendUserHalf } from '../../src/page.ts';
import type { PageResult } from '../../src/page.ts';

declare const WINDOW_URL: string;
declare const GATEWAY_URL: string;
declare const ENCLAVE_PCR0: string;
declare const ENCLAVE_PCR16: string;
declare const TEST_ROOT: string;

declare global {
  interface Window {
    liveResults: PageResult[];
    askLive: (recordID: string) => Promise<{ page: number; server: string; milliseconds: number }>;
  }
}

const connection = {
  gatewayURL: GATEWAY_URL,
  enclaveKeys: createEnclaveKeySource({
    gatewayURL: GATEWAY_URL,
    enclavePCR0: ENCLAVE_PCR0,
    enclavePCR16: ENCLAVE_PCR16,
    ...(TEST_ROOT && {
      verifyAttestation: (input: Parameters<typeof verifyGatewayWithRoot>[0]) =>
        verifyGatewayWithRoot(input, TEST_ROOT)
    })
  })
};

async function post(path: string, body: object) {
  const response = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  return response.text();
}

async function open(recordID: string | null) {
  const startSession = () => post('/session', { recordID });
  const result = await openFiducyWindow({ windowURL: WINDOW_URL, startSession });
  if (result.ok && result.value.handle) await post('/handle', { handle: result.value.handle });
  window.liveResults.push(result);
}

window.liveResults = [];
document.querySelector('#connect')?.addEventListener('click', () => open(null));
document.querySelector('#unlock')?.addEventListener('click', () => {
  const [first] = window.liveResults;
  if (first?.ok) open(first.value.recordID);
});

window.askLive = async (recordID) => {
  const saved = await readTicket(recordID);
  const requestID = createRequestID();
  const startedAt = performance.now();
  const [page, server] = await Promise.all([
    sendUserHalf(connection, { ticket: saved?.ticket ?? '', requestID, call: null }),
    post('/ask', { requestID })
  ]);
  return { page: page.status, server, milliseconds: performance.now() - startedAt };
};
