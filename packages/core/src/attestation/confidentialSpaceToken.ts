import { decodeBase64 } from './bytes.ts';
import { MAXIMUM_TOKEN_LENGTH } from './constants.ts';
import { MalformedDocumentError } from './errors.ts';

import type { Bytes } from '../types.ts';
import type { ConfidentialSpaceToken } from './types.ts';

function decodeBase64URL(text: string): Bytes {
  return decodeBase64(text.replaceAll('-', '+').replaceAll('_', '/'));
}

export function isJSONObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJSONObject(encoded: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(decodeBase64URL(encoded)));
  if (!isJSONObject(value)) throw new MalformedDocumentError('Token part is not an object');
  return value;
}

function readCertificateChain(value: unknown): Bytes[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
    throw new MalformedDocumentError('Token has no certificate chain');
  }
  return value.map(decodeBase64).reverse();
}

export function parseConfidentialSpaceToken(document: Bytes): ConfidentialSpaceToken {
  if (document.length > MAXIMUM_TOKEN_LENGTH) throw new MalformedDocumentError('Token is too long');
  const parts = new TextDecoder().decode(document).split('.');
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  if (parts.length !== 3 || !encodedHeader || !encodedClaims || !encodedSignature) {
    throw new MalformedDocumentError('Token must have three parts');
  }
  try {
    const header = parseJSONObject(encodedHeader);
    return {
      algorithm: header.alg,
      certificateChain: readCertificateChain(header.x5c),
      claims: parseJSONObject(encodedClaims),
      signedBytes: new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`),
      signature: decodeBase64URL(encodedSignature)
    };
  } catch (error) {
    throw new MalformedDocumentError(error instanceof Error ? error.message : String(error));
  }
}
