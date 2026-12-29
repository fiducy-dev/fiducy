import { describe, expect, it } from 'bun:test';

import { decodeWrappedSecret } from '../src';
import { createRecoveryCode, deriveRecoveryKeys } from '../src/recoveryCodes';
import { generateWrappingKey, unwrapWrappingKey } from '../src';

const CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){7}$/;

async function openWithCode(recoveryCode: string, wrappedWrappingKey: string) {
    const wrapped = decodeWrappedSecret(wrappedWrappingKey);
    if (!wrapped) return 'malformed';
    const { prfKey } = await deriveRecoveryKeys(recoveryCode);
    const result = await unwrapWrappingKey(prfKey, { credentialID: prfKey.credentialID, wrapped });
    return result.ok ? result.value : result.error;
}

describe('recovery code', () => {
    it('looks like eight groups of four letters and digits', async () => {
        const {recoveryCode } = await createRecoveryCode(generateWrappingKey());
        expect(recoveryCode).toMatch(CODE_PATTERN);
    });

    it ('opens the wrapping key it was made for', async () => {
        const wrappingKey = generateWrappingKey();
        const { recoveryCode, method } = await createRecoveryCode(wrappingKey);
        expect(method.kind).toBe('recovery_code');
        expect(await openWithCode(recoveryCode, method.wrappedWrappingKey)).toEqual(wrappingKey);
    });

    it ('still opens when typed in lower case, without dashes, or with O for 0', async () => {
        const wrappingKey = generateWrappingKey();
        const { recoveryCode, method } = await createRecoveryCode(wrappingKey);
        const typed = recoveryCode.replaceAll('-', ' ').toLowerCase().replaceAll('0', 'o');
        expect(await openWithCode(typed, method.wrappedWrappingKey)).toEqual(wrappingKey);
    });

    it('does not open with another code', async () => {
        const { method } = await createRecoveryCode(generateWrappingKey());
        const other = await createRecoveryCode(generateWrappingKey());
        expect(await openWithCode(other.recoveryCode, method.wrappedWrappingKey)).toBe(
            'wrong_key_or_tampered'
        );
    });

    it('gives the same proof everytime, and a different one per code', async () => {
        const { recoveryCode, method } = await createRecoveryCode(generateWrappingKey());
        const other = await createRecoveryCode(generateWrappingKey());
        expect((await deriveRecoveryKeys(recoveryCode)).proof).toBe(method.proof);
        expect(other.method.proof).not.toBe(method.proof);
    })
})