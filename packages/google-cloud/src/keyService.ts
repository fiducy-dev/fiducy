import { fail, succeed } from '@fiducy/core';
import type { Bytes } from '@fiducy/core';
import type { UnwrapShareFailure } from '@fiducy/fiducy-share';

import { createAccessTokenSource } from './accessToken.ts';
import { postToGoogle } from './request.ts';
import type { GoogleKeyService, GoogleKeyServiceOptions, KeyContext } from './types.ts';
import type { GoogleResponse } from './types.ts';

const KEY_SERVICE_ENDPOINT = 'https://cloudkms.googleapis.com';
const REFUSED_STATUSES = [401, 403, 404];

export function createGoogleKeyService(options: GoogleKeyServiceOptions): GoogleKeyService {
  const { certificateAuthority, keyServiceEndpoint = KEY_SERVICE_ENDPOINT } = options;
  const readAccessToken = createAccessTokenSource(options);

  const send = async (keyName: string, action: string, body: Record<string, unknown>) =>
    postToGoogle(`${keyServiceEndpoint}/v1/${keyName}:${action}`, body, {
      certificateAuthority,
      accessToken: await readAccessToken()
    });

  return {
    encrypt: async (keyName, context, plaintext) => {
      const { status, body } = await send(keyName, 'encrypt', {
        plaintext: encodeBase64(plaintext),
        additionalAuthenticatedData: encodeContext(context)
      });
      if (status !== 200 || typeof body.ciphertext !== 'string') {
        throw new Error(`The key service did not encrypt (status ${status})`);
      }
      return decodeBase64(body.ciphertext);
    },
    decrypt: async (keyName, context, ciphertext) => {
      try {
        const response = await send(keyName, 'decrypt', {
          ciphertext: encodeBase64(ciphertext),
          additionalAuthenticatedData: encodeContext(context)
        });
        const { plaintext } = response.body;
        if (response.status !== 200) return fail(toUnwrapShareFailure(response));
        return typeof plaintext === 'string'
          ? succeed(decodeBase64(plaintext))
          : fail('kms_refused');
      } catch (error) {
        console.error(`Key service failed: ${error instanceof Error ? error.message : 'unknown'}`);
        return fail('kms_unavailable');
      }
    }
  };
}

function toUnwrapShareFailure({ status, body }: GoogleResponse): UnwrapShareFailure {
  if (REFUSED_STATUSES.includes(status)) return 'kms_refused';
  if (status !== 400) return 'kms_unavailable';
  const { error } = body as { error?: { status?: unknown } };
  return error?.status === 'FAILED_PRECONDITION' ? 'kms_refused' : 'wrong_key_or_tampered';
}

function encodeContext(context: KeyContext): string {
  const entries = Object.entries(context).sort(([first], [second]) => (first < second ? -1 : 1));
  return encodeBase64(new TextEncoder().encode(JSON.stringify(entries)));
}

function encodeBase64(bytes: Bytes): string {
  return Buffer.from(bytes).toString('base64');
}

function decodeBase64(text: string): Bytes {
  return new Uint8Array(Buffer.from(text, 'base64'));
}
