import { DecryptCommand, KMSClient } from '@aws-sdk/client-kms';
import type {
  DecryptCommandOutput,
  EncryptCommand,
  EncryptCommandOutput,
  GenerateDataKeyWithoutPlaintextCommand,
  GenerateDataKeyWithoutPlaintextCommandOutput
} from '@aws-sdk/client-kms';
import { FetchHttpHandler } from '@smithy/fetch-http-handler';

import type { Bytes } from '@fiducy/core';

import { readRecipientEnvelope } from './cms.ts';
import type { AttestedKMSOptions, KMSSender } from './types.ts';

const QUANTUM_SAFE_KEY_EXCHANGE = 'X25519MLKEM768';
const TIMEOUT_MILLISECONDS = 5_000;
const RECIPIENT_KEY = {
  name: 'RSA-OAEP',
  hash: 'SHA-256',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1])
};

export async function createAttestedKMSClient({
  attest,
  certificateAuthority,
  ...connection
}: AttestedKMSOptions): Promise<KMSSender> {
  const uses: KeyUsage[] = ['encrypt', 'decrypt'];
  const { publicKey, privateKey } = await crypto.subtle.generateKey(RECIPIENT_KEY, false, uses);
  const encodedPublicKey = new Uint8Array(await crypto.subtle.exportKey('spki', publicKey));
  const tls = { ecdhCurve: QUANTUM_SAFE_KEY_EXCHANGE, ca: certificateAuthority };
  const customFetch = (request: Request) => fetch(request, { tls } as RequestInit);
  const requestHandler = new FetchHttpHandler({
    customFetch: customFetch as typeof fetch,
    requestTimeout: TIMEOUT_MILLISECONDS
  });
  const client = new KMSClient({ ...connection, requestHandler });

  const decrypt = async (command: DecryptCommand): Promise<DecryptCommandOutput> => {
    const attested = new DecryptCommand({
      ...command.input,
      Recipient: {
        KeyEncryptionAlgorithm: 'RSAES_OAEP_SHA_256',
        AttestationDocument: await attest(encodedPublicKey)
      }
    });
    const { CiphertextForRecipient, ...output } = await client.send(attested);
    if (!CiphertextForRecipient) throw new Error('KMS did not answer for this enclave');
    const envelope = new Uint8Array(CiphertextForRecipient);
    return { ...output, Plaintext: await openEnvelope(privateKey, envelope) };
  };

  function send(command: DecryptCommand): Promise<DecryptCommandOutput>;
  function send(command: EncryptCommand): Promise<EncryptCommandOutput>;
  function send(
    command: GenerateDataKeyWithoutPlaintextCommand
  ): Promise<GenerateDataKeyWithoutPlaintextCommandOutput>;
  function send(command: DecryptCommand | EncryptCommand | GenerateDataKeyWithoutPlaintextCommand) {
    if (command instanceof DecryptCommand) return decrypt(command);
    return client.send(command as EncryptCommand);
  }
  return { send };
}

async function openEnvelope(privateKey: CryptoKey, message: Bytes): Promise<Bytes> {
  const envelope = readRecipientEnvelope(message);
  if (!envelope) throw new Error('The answer of KMS could not be read');
  const { encryptedKey, initializationVector, ciphertext } = envelope;
  const contentKey = await crypto.subtle.decrypt('RSA-OAEP', privateKey, encryptedKey);
  const key = await crypto.subtle.importKey('raw', contentKey, 'AES-CBC', false, ['decrypt']);
  new Uint8Array(contentKey).fill(0);
  const algorithm = { name: 'AES-CBC', iv: initializationVector };
  return new Uint8Array(await crypto.subtle.decrypt(algorithm, key, ciphertext));
}
