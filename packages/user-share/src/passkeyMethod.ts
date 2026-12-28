import { succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';
import type { NewUnlockMethod } from '@fiducy/fiducy-share';

import { encodeBase64URL, encodeWrappedSecret } from './encoding.ts';
import { createPasskey } from './passkey.ts';
import type { PasskeyFailure, WindowDependencies } from './types.ts';
import { derivePrfKey, wrapWrappingKey } from './wrap.ts';

export async function createPasskeyMethod(
  { relyingPartyID, accountName }: WindowDependencies,
  wrappingKey: Bytes
): Promise<Result<NewUnlockMethod, PasskeyFailure>> {
  const created = await createPasskey({ relyingPartyID, accountName });
  if (!created.ok) return created;

  const { credentialID, userHandle, publicKey, publicKeyAlgorithm, prfOutput } = created.value;
  const prfKey = await derivePrfKey(prfOutput, credentialID);
  prfOutput.fill(0);
  const { wrapped } = await wrapWrappingKey(prfKey, wrappingKey);
  const passkey = {
    credentialID: encodeBase64URL(credentialID),
    userHandle: encodeBase64URL(userHandle),
    publicKey: encodeBase64URL(publicKey),
    publicKeyAlgorithm
  };
  return succeed({ kind: 'passkey', passkey, wrappedWrappingKey: encodeWrappedSecret(wrapped) });
}
