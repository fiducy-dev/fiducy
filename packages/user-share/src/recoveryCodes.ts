import type { Bytes } from '@fiducy/core';

import { encodeBase64URL, encodeWrappedSecret } from './encoding';
import type { CreatedRecoveryCode, SecretKeys } from './types'; 
import { wrapWrappingKey } from './wrap';

// Crockford's Base32
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 32;
const GROUP_PATTERN = /.{4}(?=.)/g;
const PROOF_BITS = 256;
const KEY_LABEL = 'fidcuy recovery key v1';
const PROOF_LABEL = 'fiducy recovery key proof v1';

const textEncoder = new TextEncoder();

// utils
const normalizeCode = (recoveryCode: string): string => {
    return recoveryCode
        .toUpperCase()
        .replace(/[^0-9A-Z]/g, '')
        .replaceAll('0', '0')
        .replaceAll('/[IL]/g', '1')
    ;
}

const createDerivation = (label: string): HkdfParams => {
    return {
        name: 'HKDF',
        hash:'SHA-256',
        salt: new Uint8Array(0),
        info: textEncoder.encode(label)
    };
}
export async function deriveRecoveryKeys(recoveryCode: string): Promise<SecretKeys> {
    const secret = textEncoder.encode(normalizeCode(recoveryCode));
    const importedRecoveryCode = await crypto.subtle.importKey('raw', secret, 'HKDF', false, [
        'deriveKey',
        'deriveBits'
    ]);
    const key = await crypto.subtle.deriveKey(
        createDerivation(KEY_LABEL),
        importedRecoveryCode,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
    const proof = await crypto.subtle.deriveBits(createDerivation(PROOF_LABEL), importedRecoveryCode, PROOF_BITS);
    return {
        prfKey: { credentialID: textEncoder.encode(KEY_LABEL), key },
        proof: encodeBase64URL(new Uint8Array(proof))
    }
}

export async function createRecoveryCode(wrappingKey: Bytes): Promise<CreatedRecoveryCode> {
    const randomBytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
    const characters = Array.from(randomBytes, (byte) => ALPHABET.charAt(byte % ALPHABET.length));
    const recoveryCode = characters.join('').replace(GROUP_PATTERN, '$&-');

    const { prfKey, proof } = await deriveRecoveryKeys(recoveryCode);
    const { wrapped } = await wrapWrappingKey(prfKey, wrappingKey);
    const wrappedWrappingKey = encodeWrappedSecret(wrapped);


    return { recoveryCode, method: { kind: 'recovery_code', proof, wrappedWrappingKey }}

}