import type { Bytes } from '@fiducy/core';

const LENGTH_PREFIX = 4;

const textEncoder = new TextEncoder();

export function encodeText(text: string): Bytes {
  return textEncoder.encode(text);
}

// Puts each field's length in front of it, so ("ab", "c") and ("a", "bc") never encode the same.
export function encodeTextFields(texts: readonly string[]): Bytes {
  const fields = texts.map(encodeText);
  const encoded = new Uint8Array(
    fields.reduce((sum, field) => sum + LENGTH_PREFIX + field.length, 0)
  );
  const view = new DataView(encoded.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length);
    encoded.set(field, offset + LENGTH_PREFIX);
    offset += LENGTH_PREFIX + field.length;
  }
  return encoded;
}

export function encodeBase64URL(bytes: Bytes): string {
  return Buffer.from(bytes).toString('base64url');
}

export function decodeBase64URL(text: string): Bytes {
  return new Uint8Array(Buffer.from(text, 'base64url'));
}

export async function hashBytes(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export function areBytesEqual(first: Bytes, second: Bytes): boolean {
  return first.length === second.length && first.every((byte, index) => byte === second[index]);
}

export function generateRandomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}
