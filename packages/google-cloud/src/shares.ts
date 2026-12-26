import type { RecordContext, SecretSource, ShareWrapper } from '@fiducy/fiducy-share';

import type { GoogleKeyService, KeyContext } from './types.ts';

const SECRET_LENGTH = 32;

export function createGoogleShareWrapper(
  keyService: GoogleKeyService,
  keyName: string
): ShareWrapper {
  const describeRecord = ({ appID, recordID }: RecordContext): KeyContext => ({
    fiducyAppID: appID,
    fiducyRecordID: recordID
  });
  return {
    wrap: async (context, fiducyShare) => {
      const wrapped = await keyService.encrypt(keyName, describeRecord(context), fiducyShare);
      return Buffer.from(wrapped).toString('base64url');
    },
    unwrap: (context, wrapped) =>
      keyService.decrypt(
        keyName,
        describeRecord(context),
        new Uint8Array(Buffer.from(wrapped, 'base64url'))
      )
  };
}

export function createGoogleSecretSource(
  keyService: GoogleKeyService,
  keyName: string,
  purpose: string
): SecretSource {
  const context = { fiducyPurpose: purpose };
  return {
    create: async () => {
      const secret = crypto.getRandomValues(new Uint8Array(SECRET_LENGTH));
      const wrapped = await keyService.encrypt(keyName, context, secret);
      secret.fill(0);
      return Buffer.from(wrapped).toString('base64url');
    },
    open: (wrapped) =>
      keyService.decrypt(keyName, context, new Uint8Array(Buffer.from(wrapped, 'base64url')))
  };
}
