import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';

import type { Bytes } from '@fiducy/core';
import { $ } from 'bun';

const SELF_SIGNED = ['-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'];

export async function createEnvelope(
  folder: string,
  publicKey: Bytes,
  plaintext: Bytes,
  isStreamed: boolean
): Promise<Bytes> {
  const pem = `-----BEGIN PUBLIC KEY-----\n${Buffer.from(publicKey).toString('base64')}\n-----END PUBLIC KEY-----\n`;
  const file = `${folder}/${crypto.randomUUID()}`;
  await Bun.write(`${file}.pub`, pem);
  const extension = 'subjectKeyIdentifier=hash';
  await $`openssl req -new -key ${folder}/tls.key -subj /CN=recipient -addext ${extension} -out ${file}.csr`.quiet();
  await $`openssl x509 -req -in ${file}.csr -copy_extensions copy -force_pubkey ${file}.pub -CA ${folder}/tls.crt -CAkey ${folder}/tls.key -days 2 -out ${file}.crt`.quiet();
  const stream = isStreamed ? ['-stream'] : [];
  const oaep = ['rsa_padding_mode:oaep', 'rsa_oaep_md:sha256', 'rsa_mgf1_md:sha256'];
  const keyOptions = oaep.flatMap((option) => ['-keyopt', option]);
  await Bun.write(`${file}.in`, plaintext);
  await $`openssl cms -encrypt -binary -aes-256-cbc -outform DER ${stream} -keyid -in ${file}.in -out ${file}.der -recip ${file}.crt ${keyOptions}`.quiet();
  return new Uint8Array(await Bun.file(`${file}.der`).arrayBuffer());
}

export async function startAttestedKMS(keyExchanges: string) {
  const folder = await mkdtemp(`${tmpdir()}/fiducy-kms-`);
  await $`openssl req ${SELF_SIGNED} -keyout ${folder}/tls.key -out ${folder}/tls.crt -subj /CN=localhost -addext subjectAltName=DNS:localhost`.quiet();
  const certificate = await Bun.file(`${folder}/tls.crt`).text();
  const plaintexts = new Map<string, Bytes>();
  const requests: Array<Record<string, unknown>> = [];
  let isAnswerPlain = false;

  async function answer(action: string, body: Record<string, unknown>) {
    if (action.endsWith('.Encrypt')) {
      const ciphertext = Buffer.from(crypto.randomUUID()).toString('base64');
      plaintexts.set(ciphertext, decodeBase64(body.Plaintext));
      return { CiphertextBlob: ciphertext };
    }
    const plaintext = plaintexts.get(String(body.CiphertextBlob)) ?? new Uint8Array();
    if (isAnswerPlain) return { Plaintext: Buffer.from(plaintext).toString('base64') };
    const recipient = body.Recipient as { AttestationDocument: string };
    const publicKey = decodeBase64(recipient.AttestationDocument);
    const envelope = await createEnvelope(folder, publicKey, plaintext, true);
    return { CiphertextForRecipient: Buffer.from(envelope).toString('base64') };
  }

  const key = await Bun.file(`${folder}/tls.key`).text();
  const options = { key, cert: certificate, ecdhCurve: keyExchanges };
  const server = createServer(options, async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(body);
    const reply = await answer(String(request.headers['x-amz-target']), body);
    response.setHeader('content-type', 'application/x-amz-json-1.1');
    response.end(JSON.stringify(reply));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));

  return {
    connection: {
      region: 'us-east-1',
      endpoint: `https://localhost:${(server.address() as AddressInfo).port}`,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      maxAttempts: 1,
      certificateAuthority: certificate
    },
    folder,
    requests,
    answerPlain: () => {
      isAnswerPlain = true;
    },
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await rm(folder, { recursive: true });
    }
  };
}

function decodeBase64(text: unknown): Bytes {
  return new Uint8Array(Buffer.from(String(text), 'base64'));
}
