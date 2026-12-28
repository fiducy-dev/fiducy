import { connectKey, createEnclaveKeySource, createRequestID } from '@fiducy/enclave-channel';
import { requestTicket, sendUserHalf } from '@fiducy/enclave-channel';
import type { ConnectSession } from '@fiducy/enclave-channel';

import { verifyGatewayWithRoot } from '../../core/src/attestation/gateway.ts';

export interface PageInput {
  gatewayURL: string;
  enclavePCR0: string;
  enclavePCR16: string;
  rootFingerprint: string;
}

declare global {
  interface Window {
    connectInPage: (input: PageInput, session: ConnectSession, apiKey: string) => Promise<string[]>;
    sendHalfInPage: (input: PageInput, ticket: string, requestID: string) => Promise<string>;
    createRequestID: () => string;
  }
}

function createConnection({ gatewayURL, enclavePCR0, enclavePCR16, rootFingerprint }: PageInput) {
  const enclaveKeys = createEnclaveKeySource({
    gatewayURL,
    enclavePCR0,
    enclavePCR16,
    verifyAttestation: (input) => verifyGatewayWithRoot(input, rootFingerprint)
  });
  return { gatewayURL, enclaveKeys };
}

window.createRequestID = createRequestID;

window.connectInPage = async (input, session, apiKey) => {
  const connection = createConnection(input);
  const connected = await connectKey(connection, session, 'openai', apiKey);
  if (!connected.ok) return [connected.error];
  const { recordID, handle, userShare } = connected.value;
  const issued = await requestTicket(connection, session, recordID, userShare);
  return issued.ok ? [recordID, handle, issued.value.ticket] : [issued.error];
};

window.sendHalfInPage = async (input, ticket, requestID) => {
  const half = { ticket, requestID, call: null };
  const response = await sendUserHalf(createConnection(input), half);
  return response.headers.get('x-fiducy-error') ?? String(response.status);
};
