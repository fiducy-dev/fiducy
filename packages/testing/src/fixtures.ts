export const SAMPLE_API_KEY = 'sk-proj-a81fQ7mXv2Lr9Tn4Wd6Hc3Bk8Pz1Ys5Ue0Ji7Ga2Rf9c2e';
export const SAMPLE_APP_SECRET = 'app_sk_live_3n8Qw2Vx7Rt5Ym1Kp4Lz';
export const SAMPLE_HANDLE =
  'kh_4Gd9Zq2Wm7Xr1Tn8Lb5Vc3.f3a9Kq2Wm7Xr1Tn8Lb5Vc3Hj6Ps0Ue4Yi9Oa2Rd7Fg1';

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
