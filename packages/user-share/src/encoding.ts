import type { Bytes } from "@fiducy/core";
import { NONCE_LENGTH, type WrappedSecret } from "./types";

const VERSION_LENGTH = 1;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

export function encodeBase64URL(bytes: Bytes): string {
    const base64 = btoa(String.fromCharCode(...bytes));
    return base64.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};

export function decodeBase64URL(text: string): Bytes | null {
    if (!BASE64URL_PATTERN.test(text)) return null;
    try {
        const characters = atob(text.replaceAll('-', '+').replaceAll('-', '/'));
        return Uint8Array.from(characters, (character) => character.charCodeAt(0));
    } catch {
        return null;
    }
}

export function encodeWrappedSecret({ version, nonce, ciphertext }: WrappedSecret): string {
    return encodeBase64URL(new Uint8Array([ version, ...nonce, ...ciphertext ]));
};


export function decodeWrappedSecret(text: string): WrappedSecret | null {
    const bytes = decodeBase64URL(text);
    const version = bytes?.[0];
    if (!bytes || version === undefined) return null;

    const ciphertextStart = VERSION_LENGTH + NONCE_LENGTH;
    return {
        version,
        nonce: bytes.slice(VERSION_LENGTH, ciphertextStart),
        ciphertext: bytes.slice(ciphertextStart)
    };
};