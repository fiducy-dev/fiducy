import type { Bytes } from '@fiducy/core';

import type { ASN1Element, RecipientEnvelope } from './types.ts';

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const OCTET_STRING = 0x04;
const OBJECT_IDENTIFIER = 0x06;
const EXPLICIT_CONTENT = 0xa0;
const ENCRYPTED_CONTENT_TAGS = [0x80, 0xa0];
const CONSTRUCTED_BIT = 0x20;
const HIGH_TAG_NUMBER = 0x1f;
const INDEFINITE_LENGTH = 0x80;
const MAXIMUM_LENGTH_BYTES = 4;
const MAXIMUM_DEPTH = 12;

const ENVELOPED_DATA = '2a864886f70d010703';
const RSA_OAEP = '2a864886f70d010107';
const AES_256_CBC = '60864801650304012a';

export function readRecipientEnvelope(message: Bytes): RecipientEnvelope | null {
  try {
    return readEnvelope(message);
  } catch {
    return null;
  }
}

function readEnvelope(message: Bytes): RecipientEnvelope {
  const root = readElement(message, 0, 0);
  if (root.end !== message.length) throw new Error('Extra bytes after the envelope');
  const [contentType, content] = expectTag(root, SEQUENCE).children;
  expectObject(contentType, ENVELOPED_DATA);
  const [envelope] = expectTag(content, EXPLICIT_CONTENT).children;
  const parts = expectTag(envelope, SEQUENCE).children;
  const recipients = parts.find(({ tag }) => tag === SET);
  const [recipient, ...otherRecipients] = expectTag(recipients, SET).children;
  if (otherRecipients.length > 0) throw new Error('More than one recipient');
  const [version, , keyAlgorithm, encryptedKey] = expectTag(recipient, SEQUENCE).children;
  expectTag(version, INTEGER);
  expectObject(expectTag(keyAlgorithm, SEQUENCE).children[0], RSA_OAEP);

  const [, contentAlgorithm, encryptedContent] = expectTag(parts.at(-1), SEQUENCE).children;
  const [cipher, initializationVector] = expectTag(contentAlgorithm, SEQUENCE).children;
  expectObject(cipher, AES_256_CBC);
  if (!encryptedContent || !ENCRYPTED_CONTENT_TAGS.includes(encryptedContent.tag)) {
    throw new Error('No encrypted content');
  }
  return {
    encryptedKey: expectTag(encryptedKey, OCTET_STRING).content,
    initializationVector: expectTag(initializationVector, OCTET_STRING).content,
    ciphertext: joinContent(encryptedContent)
  };
}

function readElement(bytes: Bytes, start: number, depth: number): ASN1Element {
  const tag = readByte(bytes, start);
  const lengthByte = readByte(bytes, start + 1);
  if (depth > MAXIMUM_DEPTH || (tag & HIGH_TAG_NUMBER) === HIGH_TAG_NUMBER) {
    throw new Error('Unexpected element');
  }
  const isConstructed = (tag & CONSTRUCTED_BIT) !== 0;
  if (lengthByte === INDEFINITE_LENGTH) {
    if (!isConstructed) throw new Error('Unexpected length');
    const { children, end } = readChildren(bytes, start + 2, null, depth);
    return { tag, content: bytes.slice(start + 2, end), children, end: end + 2 };
  }
  const { contentStart, contentEnd } = readLength(bytes, start + 1, lengthByte);
  const content = bytes.slice(contentStart, contentEnd);
  const children = isConstructed
    ? readChildren(bytes, contentStart, contentEnd, depth).children
    : [];
  return { tag, content, children, end: contentEnd };
}

function readChildren(bytes: Bytes, start: number, end: number | null, depth: number) {
  const children: ASN1Element[] = [];
  let offset = start;
  const isAtEnd = () =>
    end === null
      ? readByte(bytes, offset) === 0 && readByte(bytes, offset + 1) === 0
      : offset >= end;
  while (!isAtEnd()) {
    const child = readElement(bytes, offset, depth + 1);
    children.push(child);
    offset = child.end;
  }
  if (end !== null && offset !== end) throw new Error('An element is longer than its parent');
  return { children, end: offset };
}

function readLength(bytes: Bytes, lengthStart: number, lengthByte: number) {
  const lengthBytes = lengthByte < INDEFINITE_LENGTH ? 0 : lengthByte - INDEFINITE_LENGTH;
  if (lengthBytes > MAXIMUM_LENGTH_BYTES) throw new Error('Unexpected length');
  const contentStart = lengthStart + 1 + lengthBytes;
  let length = lengthBytes === 0 ? lengthByte : 0;
  for (let index = 1; index <= lengthBytes; index += 1) {
    length = length * 256 + readByte(bytes, lengthStart + index);
  }
  const contentEnd = contentStart + length;
  if (contentEnd > bytes.length) throw new Error('The envelope is cut off');
  return { contentStart, contentEnd };
}

function readByte(bytes: Bytes, offset: number): number {
  const byte = bytes[offset];
  if (byte === undefined) throw new Error('The envelope is cut off');
  return byte;
}

function joinContent({ content, children }: ASN1Element): Bytes {
  if (children.length === 0) return content;
  const parts = children.map((child) => {
    if ((child.tag & ~CONSTRUCTED_BIT) !== OCTET_STRING) throw new Error('Unexpected element');
    return joinContent(child);
  });
  return new Uint8Array(Buffer.concat(parts));
}

function expectTag(element: ASN1Element | undefined, tag: number): ASN1Element {
  if (element?.tag !== tag) throw new Error('Unexpected element');
  return element;
}

function expectObject(element: ASN1Element | undefined, identifier: string): void {
  const { content } = expectTag(element, OBJECT_IDENTIFIER);
  if (Buffer.from(content).toString('hex') !== identifier) throw new Error('Unexpected algorithm');
}
