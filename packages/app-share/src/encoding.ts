import type { Bytes } from '@fiducy/core';

const LENGTH_PREFIX = 4;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeText(text: string): Bytes {
  return textEncoder.encode(text);
}

export function decodeText(bytes: Bytes): string {
  return textDecoder.decode(bytes);
}

export function encodeNumber(value: number): Bytes {
  const encoded = new Uint8Array(LENGTH_PREFIX);
  new DataView(encoded.buffer).setUint32(0, value);
  return encoded;
}

// Puts each field's length in front of it, so ("ab", "c") and ("a", "bc") never encode the same.
export function encodeFields(fields: readonly Bytes[]): Bytes {
  const totalLength = fields.reduce((sum, field) => sum + LENGTH_PREFIX + field.length, 0);
  const encoded = new Uint8Array(totalLength);
  let offset = 0;
  for (const field of fields) {
    encoded.set(encodeNumber(field.length), offset);
    encoded.set(field, offset + LENGTH_PREFIX);
    offset += LENGTH_PREFIX + field.length;
  }
  return encoded;
}

// The reverse of encodeFields. Returns null if a field is cut short or bytes are left over.
export function decodeFields(encoded: Bytes): Bytes[] | null {
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const fields: Bytes[] = [];
  let offset = 0;
  while (offset < encoded.length) {
    if (offset + LENGTH_PREFIX > encoded.length) return null;
    const start = offset + LENGTH_PREFIX;
    const end = start + view.getUint32(offset);
    if (end > encoded.length) return null;
    fields.push(encoded.slice(start, end));
    offset = end;
  }
  return fields;
}

export function encodeBase64URL(bytes: Bytes): string {
  return Buffer.from(bytes).toString('base64url');
}

// Buffer skips characters it doesn't know, so encode again and compare to refuse them.
export function decodeBase64URL(text: string): Bytes | null {
  const bytes = new Uint8Array(Buffer.from(text, 'base64url'));
  return encodeBase64URL(bytes) === text ? bytes : null;
}

export async function hashBytes(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export function areBytesEqual(first: Bytes, second: Bytes): boolean {
  return first.length === second.length && first.every((byte, index) => byte === second[index]);
}
