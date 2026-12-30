import { XWing } from '@hpke/hybridkem-x-wing';
import { sha3_256, shake256 } from 'mlkem';

import type { Bytes } from '@fiducy/core';

import { decodeBase64URL } from './encoding.ts';
import type { MLKEMCrypto, NativeDecapsulationKey } from './types.ts';

const ML_KEM = 'ML-KEM-768';
const ML_KEM_SEED_LENGTH = 64;
const ML_KEM_CIPHERTEXT_LENGTH = 1088;
const EXPANDED_LENGTH = 96;
const X25519_LENGTH = 32;
const X25519_BASE_POINT = new Uint8Array(X25519_LENGTH).fill(9, 0, 1);
const X25519_PKCS8_PREFIX = decodeBase64URL('MC4CAQAwBQYDK2VuBCIEIA') ?? new Uint8Array();
const X_WING_LABEL = new TextEncoder().encode('\\.//^\\');

const mlKEMCrypto = crypto.subtle as unknown as MLKEMCrypto;

export function createHybridKeyExchange(): XWing {
  const keyExchange = new XWing();
  const nativeKeys = new WeakMap<object, Promise<NativeDecapsulationKey | null>>();
  const decapsulateInLibrary = keyExchange.decap.bind(keyExchange);

  const importPrivateKey = async (privateKey: CryptoKey) =>
    importNativeKey(new Uint8Array(await keyExchange.serializePrivateKey(privateKey)));

  keyExchange.decap = async (input) => {
    const { recipientKey, enc } = input;
    const privateKey = 'privateKey' in recipientKey ? recipientKey.privateKey : recipientKey;
    const importing = nativeKeys.get(privateKey) ?? importPrivateKey(privateKey);
    nativeKeys.set(privateKey, importing);
    const nativeKey = await importing;
    const isRightLength = enc.byteLength === keyExchange.encSize;
    if (!nativeKey || !isRightLength) return decapsulateInLibrary(input);
    const isView = ArrayBuffer.isView(enc);
    const encapsulatedKey = isView
      ? new Uint8Array(enc.buffer, enc.byteOffset, enc.byteLength)
      : new Uint8Array(enc);
    return decapsulate(nativeKey, encapsulatedKey as Bytes);
  };
  return keyExchange;
}

async function importNativeKey(seed: Bytes): Promise<NativeDecapsulationKey | null> {
  const expanded = new Uint8Array(
    shake256.create({ dkLen: EXPANDED_LENGTH }).update(seed).digest()
  );
  const x25519PrivateKey = expanded.subarray(ML_KEM_SEED_LENGTH);
  const pkcs8 = Uint8Array.from([...X25519_PKCS8_PREFIX, ...x25519PrivateKey]);
  try {
    const mlKEMSeed = expanded.subarray(0, ML_KEM_SEED_LENGTH);
    const [mlKEMKey, x25519Key] = await Promise.all([
      mlKEMCrypto.importKey('raw-seed', mlKEMSeed, ML_KEM, false, ['decapsulateBits']),
      crypto.subtle.importKey('pkcs8', pkcs8, 'X25519', false, ['deriveBits'])
    ]);
    const x25519PublicKey = await deriveX25519Bits(x25519Key, X25519_BASE_POINT);
    return { mlKEMKey, x25519Key, x25519PublicKey };
  } catch {
    return null;
  } finally {
    expanded.fill(0);
    pkcs8.fill(0);
  }
}

async function decapsulate(
  { mlKEMKey, x25519Key, x25519PublicKey }: NativeDecapsulationKey,
  encapsulatedKey: Bytes
): Promise<ArrayBuffer> {
  const mlKEMCiphertext = encapsulatedKey.subarray(0, ML_KEM_CIPHERTEXT_LENGTH);
  const senderPublicKey = encapsulatedKey.subarray(ML_KEM_CIPHERTEXT_LENGTH);
  const [mlKEMSecret, x25519Secret] = await Promise.all([
    mlKEMCrypto.decapsulateBits(ML_KEM, mlKEMKey, mlKEMCiphertext),
    deriveX25519Bits(x25519Key, senderPublicKey)
  ]);
  const hash = sha3_256.create().update(new Uint8Array(mlKEMSecret)).update(x25519Secret);
  hash.update(senderPublicKey).update(x25519PublicKey).update(X_WING_LABEL);
  return new Uint8Array(hash.digest()).buffer;
}

async function deriveX25519Bits(privateKey: CryptoKey, publicKey: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey('raw', publicKey, 'X25519', false, []);
  const algorithm = { name: 'X25519', public: imported };
  return new Uint8Array(await crypto.subtle.deriveBits(algorithm, privateKey, X25519_LENGTH * 8));
}
