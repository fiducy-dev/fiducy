import { KMSClient } from '@aws-sdk/client-kms';

const NAMESPACE = 'TrentService.';

interface WrappedShare {
  plaintext: string;
  context: string;
}

// A stand-in for KMS that speaks its real protocol, so the tests run the real AWS client.
export function startFakeKms() {
  const wrappedShares = new Map<string, WrappedShare>();
  const requests: Array<{ action: string; body: Record<string, unknown> }> = [];
  let failWith: { status: number; name: string } | null = null;

  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const action = (request.headers.get('x-amz-target') ?? '').replace(NAMESPACE, '');
      const body = (await request.json()) as Record<string, unknown>;
      requests.push({ action, body });
      if (failWith) return Response.json({ __type: failWith.name }, { status: failWith.status });

      const context = JSON.stringify(body.EncryptionContext);
      if (action === 'GenerateDataKey') {
        const plaintext = randomBase64(Number(body.NumberOfBytes));
        const ciphertext = randomBase64(180);
        wrappedShares.set(ciphertext, { plaintext, context });
        return Response.json({ Plaintext: plaintext, CiphertextBlob: ciphertext, KeyId: 'key' });
      }
      const wrapped = wrappedShares.get(String(body.CiphertextBlob));
      if (action === 'Decrypt' && wrapped?.context === context) {
        return Response.json({ Plaintext: wrapped.plaintext, KeyId: 'key' });
      }
      return Response.json({ __type: 'InvalidCiphertextException' }, { status: 400 });
    }
  });

  return {
    requests,
    client: new KMSClient({
      region: 'us-east-1',
      endpoint: `http://localhost:${server.port}`,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      maxAttempts: 1
    }),
    failNext: (failure: { status: number; name: string } | null) => {
      failWith = failure;
    },
    stop: () => server.stop(true)
  };
}

function randomBase64(length: number): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(length))).toString('base64');
}
