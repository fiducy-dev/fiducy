import { REQUEST_ID_HEADER, USER_HALF_ROUTE, bindToRequest } from '@fiducy/enclave-channel';
import { encodeUserHalf, postSealed, sealMessage } from '@fiducy/enclave-channel';
import type { EnclaveConnection, UserHalfContent } from '@fiducy/enclave-channel';

interface PageHalf extends UserHalfContent {
  requestID: string;
  pageOrigin: string | null;
}

export function sendPageHalf(
  connection: EnclaveConnection,
  { requestID, pageOrigin, ...content }: PageHalf
): Promise<Response> {
  return postSealed({
    ...connection,
    route: USER_HALF_ROUTE,
    headers: { [REQUEST_ID_HEADER]: requestID, ...(pageOrigin && { origin: pageOrigin }) },
    seal: (enclaveKey) => sealMessage(enclaveKey, encodeUserHalf(content), bindToRequest(requestID))
  });
}
