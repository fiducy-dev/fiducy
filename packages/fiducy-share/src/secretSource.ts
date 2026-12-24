import { DecryptCommand, GenerateDataKeyWithoutPlaintextCommand } from '@aws-sdk/client-kms';

import { createLocalKeyWrapper, fail, succeed } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';

import { decodeBase64URL, encodeBase64URL } from './encoding.ts';
import { toUnwrapShareFailure } from './shareWrapper.ts';
import type { KMSSender, SecretSource } from './types.ts';

const SECRET_LENGTH = 32;

export function createKMSSecretSource(
  client: KMSSender,
  keyARN: string,
  purpose: string
): SecretSource {
  const request = { KeyId: keyARN, EncryptionContext: { fiducyPurpose: purpose } };
  return {
    create: async () => {
      const command = new GenerateDataKeyWithoutPlaintextCommand({
        ...request,
        NumberOfBytes: SECRET_LENGTH
      });
      const { CiphertextBlob } = await client.send(command);
      if (!CiphertextBlob) throw new Error('KMS made no secret');
      return encodeBase64URL(new Uint8Array(CiphertextBlob));
    },
    open: async (wrapped) => {
      try {
        const command = new DecryptCommand({
          ...request,
          CiphertextBlob: decodeBase64URL(wrapped)
        });
        const { Plaintext } = await client.send(command);
        return Plaintext ? succeed(new Uint8Array(Plaintext)) : fail('kms_refused');
      } catch (error) {
        return fail(toUnwrapShareFailure(error));
      }
    }
  };
}

export function createLocalSecretSource(masterKey: Bytes, purpose: string): SecretSource {
  const keyWrapper = createLocalKeyWrapper(masterKey);
  return {
    create: async () => {
      const secret = crypto.getRandomValues(new Uint8Array(SECRET_LENGTH));
      return encodeBase64URL(await keyWrapper.wrap(purpose, secret));
    },
    open: async (wrapped) => {
      const secret = await keyWrapper.unwrap(purpose, decodeBase64URL(wrapped));
      return secret.ok ? secret : fail('wrong_key_or_tampered');
    }
  };
}
