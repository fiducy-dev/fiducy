export function countBytesInBase64URL(text: string): number {
  return Buffer.from(text, 'base64url').length;
}

export function flipByteInBase64URL(text: string, bytePosition: number): string {
  const bytes = new Uint8Array(Buffer.from(text, 'base64url'));
  const original = bytes[bytePosition];
  if (original === undefined) throw new Error(`No byte at position ${bytePosition}`);
  bytes[bytePosition] = original ^ 0xff;
  return Buffer.from(bytes).toString('base64url');
}
