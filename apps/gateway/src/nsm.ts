import { closeSync, openSync } from 'node:fs';

import { FFIType, dlopen, ptr } from 'bun:ffi';

import { decodeCBOR, encodeCBOR } from '@fiducy/core/attestation';

import { NSM_DEVICE_PATH, NSM_IOCTL_REQUEST, NSM_RESPONSE_MAXIMUM_BYTES } from './constants';

import type { CBORValue } from '@fiducy/core/attestation';
import type { AttestationInput } from './types';

function openLibc() {
  return dlopen('libc.so.6', {
    ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 }
  });
}

function sendToSecureModule(request: CBORValue): Uint8Array<ArrayBuffer> {
  const libc = openLibc();
  const device = openSync(NSM_DEVICE_PATH, 'r+');
  try {
    const encodedRequest = encodeCBOR(request);
    const response = new Uint8Array(NSM_RESPONSE_MAXIMUM_BYTES);
    const message = new BigUint64Array([
      BigInt(ptr(encodedRequest)),
      BigInt(encodedRequest.length),
      BigInt(ptr(response)),
      BigInt(response.length)
    ]);
    const status = libc.symbols.ioctl(device, NSM_IOCTL_REQUEST, ptr(message));
    if (status !== 0) throw new Error(`The secure module refused the request (status ${status})`);
    return response.slice(0, Number(message[3] ?? 0n));
  } finally {
    closeSync(device);
    libc.close();
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, index) => byte === right[index]);
}

export function createSecureModuleRequest(name: string, fields: [string, CBORValue][]): CBORValue {
  return new Map([[name, new Map(fields)]]);
}

export function extendAndLockPCR(index: number, data: Uint8Array, expected: Uint8Array): void {
  const extended = sendToSecureModule(
    createSecureModuleRequest('ExtendPCR', [
      ['index', index],
      ['data', new Uint8Array(data)]
    ])
  );
  const expectedResponse = encodeCBOR(
    createSecureModuleRequest('ExtendPCR', [['data', new Uint8Array(expected)]])
  );
  if (!sameBytes(extended, expectedResponse))
    throw new Error(`PCR${index} did not reach the expected value; it was extended before`);
  const locked = sendToSecureModule(createSecureModuleRequest('LockPCR', [['index', index]]));
  if (!sameBytes(locked, encodeCBOR('LockPCR'))) throw new Error(`PCR${index} could not be locked`);
}

export function readAttestationDocument(response: Uint8Array<ArrayBuffer>) {
  const decoded = decodeCBOR(response);
  const attestation = decoded instanceof Map ? decoded.get('Attestation') : null;
  const document = attestation instanceof Map ? attestation.get('document') : null;
  if (!(document instanceof Uint8Array)) throw new Error('The secure module gave no attestation');
  return document;
}

export function requestAttestation({ publicKey, userData, nonce }: AttestationInput) {
  return readAttestationDocument(
    sendToSecureModule(
      createSecureModuleRequest('Attestation', [
        ['user_data', userData ?? null],
        ['nonce', nonce ?? null],
        ['public_key', publicKey ?? null]
      ])
    )
  );
}
