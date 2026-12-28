import type { Bytes } from '@fiducy/core';

const LENGTH_PREFIX = 4;
const MAXIMUM_FIELDS = 16;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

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

export function decodeFields(encoded: Bytes): Bytes[] | null {
  const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const fields: Bytes[] = [];
  let offset = 0;
  while (offset < encoded.length) {
    if (fields.length === MAXIMUM_FIELDS) return null;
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
  const base64 = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
  return base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function decodeBase64URL(text: string): Bytes | null {
  if (!BASE64URL_PATTERN.test(text)) return null;
  try {
    const characters = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(characters, (character) => character.charCodeAt(0));
    const lastBytes = bytes.slice(bytes.length - (bytes.length % 3));
    const lastCharacters = text.slice(text.length - (text.length % 4));
    return encodeBase64URL(lastBytes) === lastCharacters ? bytes : null;
  } catch {
    return null;
  }
}

export function encodeJSON(value: unknown): Bytes {
  return encodeText(JSON.stringify(value));
}

export function decodeJSON(bytes: Bytes): unknown {
  try {
    return JSON.parse(decodeText(bytes));
  } catch {
    return null;
  }
}

export function generateRandomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

export async function hashBytes(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export function areBytesEqual(first: Bytes, second: Bytes): boolean {
  return first.length === second.length && first.every((byte, index) => byte === second[index]);
}
