import { DecryptCommand, EncryptCommand } from '@aws-sdk/client-kms';
import type { KMSClient } from '@aws-sdk/client-kms';

import { createLocalKeyWrapper, fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL } from './encoding.ts';
import type { RecordContext, ShareWrapper, UnwrapShareFailure } from './types.ts';

const REFUSED_ERRORS = [
  'AccessDeniedException',
  'DisabledException',
  'KMSInvalidStateException',
  'NotFoundException'
];
const TAMPERED_ERRORS = ['InvalidCiphertextException', 'IncorrectKeyException'];

export function createKMSShareWrapper(
  client: Pick<KMSClient, 'send'>,
  keyARN: string
): ShareWrapper {
  return {
    wrap: async (context, fiducyShare) => {
      const command = new EncryptCommand({
        KeyId: keyARN,
        Plaintext: fiducyShare,
        EncryptionContext: createEncryptionContext(context)
      });
      const { CiphertextBlob } = await client.send(command);
      if (!CiphertextBlob) throw new Error('KMS returned no wrapped share');
      return encodeBase64URL(new Uint8Array(CiphertextBlob));
    },
    unwrap: async (context, wrapped) => {
      try {
        const command = new DecryptCommand({
          KeyId: keyARN,
          CiphertextBlob: decodeBase64URL(wrapped),
          EncryptionContext: createEncryptionContext(context)
        });
        const { Plaintext } = await client.send(command);
        return Plaintext ? succeed(new Uint8Array(Plaintext)) : fail('kms_refused');
      } catch (error) {
        return fail(toUnwrapShareFailure(error));
      }
    }
  };
}

export function createLocalShareWrapper(masterKey: Bytes): ShareWrapper {
  const keyWrapper = createLocalKeyWrapper(masterKey);
  const nameRecord = ({ appID, recordID }: RecordContext) => JSON.stringify([appID, recordID]);
  return {
    wrap: async (context, fiducyShare) =>
      encodeBase64URL(await keyWrapper.wrap(nameRecord(context), fiducyShare)),
    unwrap: async (context, wrapped) => {
      const share = await keyWrapper.unwrap(nameRecord(context), decodeBase64URL(wrapped));
      return share.ok ? share : fail('wrong_key_or_tampered');
    }
  };
}

function createEncryptionContext({ appID, recordID }: RecordContext): Record<string, string> {
  return { fiducyAppID: appID, fiducyRecordID: recordID };
}

function toUnwrapShareFailure(error: unknown): UnwrapShareFailure {
  const name = error instanceof Error ? error.name : '';
  if (TAMPERED_ERRORS.includes(name)) return 'wrong_key_or_tampered';
  if (REFUSED_ERRORS.includes(name)) return 'kms_refused';
  return 'kms_unavailable';
}
