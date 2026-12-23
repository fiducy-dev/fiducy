import { DecryptCommand, GenerateDataKeyCommand } from '@aws-sdk/client-kms';
import type { KMSClient } from '@aws-sdk/client-kms';

import { createLocalKeyWrapper, fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL, generateRandomBytes } from './encoding.ts';
import { SHARE_LENGTH } from './types.ts';
import type { RecordContext } from './types.ts';

export type UnwrapShareFailure = 'kms_unavailable' | 'kms_refused' | 'wrong_key_or_tampered';

export interface NewFiducyShare {
  fiducyShare: Bytes;
  // The only form that is ever stored.
  wrappedFiducyShare: string;
}

export interface ShareSource {
  generate: (context: RecordContext) => Promise<NewFiducyShare>;
  unwrap: (context: RecordContext, wrapped: string) => Promise<Result<Bytes, UnwrapShareFailure>>;
}

const REFUSED_ERRORS = [
  'AccessDeniedException',
  'DisabledException',
  'KMSInvalidStateException',
  'NotFoundException'
];
const TAMPERED_ERRORS = ['InvalidCiphertextException', 'IncorrectKeyException'];

// KMS makes Fiducy's share and keeps the key that locks it. Both calls carry the enclave's
// attestation, so the key policy can refuse everyone else, for new shares as well as old ones.
export function createKmsShareSource(client: Pick<KMSClient, 'send'>, keyArn: string): ShareSource {
  return {
    generate: async (context) => {
      const command = new GenerateDataKeyCommand({
        KeyId: keyArn,
        NumberOfBytes: SHARE_LENGTH,
        EncryptionContext: createEncryptionContext(context)
      });
      const { Plaintext, CiphertextBlob } = await client.send(command);
      if (!Plaintext || !CiphertextBlob) throw new Error('KMS returned no share');
      return {
        fiducyShare: new Uint8Array(Plaintext),
        wrappedFiducyShare: encodeBase64URL(new Uint8Array(CiphertextBlob))
      };
    },
    unwrap: async (context, wrapped) => {
      try {
        const command = new DecryptCommand({
          KeyId: keyArn,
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

// For a laptop without AWS. Whoever has the master key can open every share, so the enclave must
// refuse to start with one, as readMasterKey does in the gateway today.
export function createLocalShareSource(masterKey: Bytes): ShareSource {
  const keyWrapper = createLocalKeyWrapper(masterKey);
  const nameOf = ({ appId, recordId }: RecordContext) => JSON.stringify([appId, recordId]);
  return {
    generate: async (context) => {
      const fiducyShare = generateRandomBytes(SHARE_LENGTH);
      const wrapped = await keyWrapper.wrap(nameOf(context), fiducyShare);
      return { fiducyShare, wrappedFiducyShare: encodeBase64URL(wrapped) };
    },
    unwrap: async (context, wrapped) => {
      const share = await keyWrapper.unwrap(nameOf(context), decodeBase64URL(wrapped));
      return share.ok ? share : fail('wrong_key_or_tampered');
    }
  };
}

// KMS refuses to unwrap a share under any other context. AWS writes it to the audit log in plain
// text, so it leaves out the user ID.
function createEncryptionContext({ appId, recordId }: RecordContext): Record<string, string> {
  return { fiducyAppID: appId, fiducyRecordID: recordId };
}

// A network problem must never look like a broken key, or the app would tell its user to add the
// key again.
function toUnwrapShareFailure(error: unknown): UnwrapShareFailure {
  const name = error instanceof Error ? error.name : '';
  if (TAMPERED_ERRORS.includes(name)) return 'wrong_key_or_tampered';
  if (REFUSED_ERRORS.includes(name)) return 'kms_refused';
  return 'kms_unavailable';
}
