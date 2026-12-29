import { fail, succeed } from '@fiducy/core';
import type { Bytes, Result } from '@fiducy/core';

import { encodeBase64URL } from './encoding';
import { PRF_OUTPUT_LENGTH } from './types';
import type { 
    CreatePasskeyInput, CreatedPasskey, PasskeyFailure,
    UsePasskeyInput, UsedPasskey
} from './types.ts';

const PRF_SALT_LABEL = 'fiducy user share v1';
const USER_HANDLE_LENGTH = 32;
const CHALLENGE_LENGTH = 32;
const ES256_ALGORITHM = -7;
const RS256_ALGORITHM = -257;


// utils
async function askBrowser(
    ask: () => Promise<Credential | null>
):  Promise<Result<PublicKeyCredential, PasskeyFailure>> {
    try {
        const credential = await ask();
        return credential ? succeed(credential as PublicKeyCredential): fail('user_cancelled');
    } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name === 'NotAllowedError') return fail('user_cancelled');
        if (name === 'SecurityError') return fail('wrong_relying_party');
        return fail('passkeys_unavailable');
    }
}

async function requestPRF(): Promise<AuthenticationExtensionsClientInputs> {
    const label = new TextEncoder().encode(PRF_SALT_LABEL);
    return { prf: { eval: { first: await crypto.subtle.digest('SHA-256', label) } } };
};

async function askAgainForPRF(relyingPartyID: string, credentialID: Bytes): Promise<Bytes | null> {
    const challenge = generateChallenge();
    const used = await usePasskey({ relyingPartyID, challenge, credentialIDs: [credentialID] });
    return used.ok ? used.value.prfOutput : null;
}

function readPRFOutput(credential: PublicKeyCredential): Bytes | null {
    const output = credential.getClientExtensionResults().prf?.results?.first;
    if (!(output instanceof ArrayBuffer)
        || output.byteLength !== PRF_OUTPUT_LENGTH) return null;
    return new Uint8Array(output);
}

function generateChallenge(): Bytes {
    return crypto.getRandomValues(new Uint8Array(CHALLENGE_LENGTH));
}

// main
export async function createPasskey({
    relyingPartyID,
    accountName,
}: CreatePasskeyInput): Promise<Result<CreatedPasskey, PasskeyFailure>> {
    if (!window.PublicKeyCredential) return fail('passkeys_unavailable');

    const userHandle = crypto.getRandomValues(new Uint8Array(USER_HANDLE_LENGTH));
    const created = await askBrowser(async () =>
        await navigator.credentials.create({
            publicKey: {
                rp: { id: relyingPartyID, name: 'Fiducy '},
                user: { id: userHandle, name: accountName, displayName: accountName },
                challenge: generateChallenge(),
                pubKeyCredParams: [
                    { type: 'public-key', alg: ES256_ALGORITHM },
                    { type: 'public-key', alg: RS256_ALGORITHM }
                ],
                authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
                attestation: 'none',
                extensions: await requestPRF()
            }
        })
    );
    if (!created.ok) return created;

    const { prf } = created.value.getClientExtensionResults();
    if (!prf?.enabled) return fail('prf_unsupported');
    const response = created.value.response as AuthenticatorAttestationResponse;
    const publicKey = response.getPublicKey();
    if (!publicKey) return fail('passkeys_unavailable');

    const credentialID = new Uint8Array(created.value?.rawId);
    const prfOutput = readPRFOutput(created.value) ?? (await askAgainForPRF(relyingPartyID, credentialID));
    if (!prfOutput) return fail('prf_unsupported');

    return succeed({
        credentialID,
        userHandle,
        publicKey: new Uint8Array(publicKey),
        publicKeyAlgorithm: response.getPublicKeyAlgorithm(),
        prfOutput
    })


}

export async function usePasskey({
    relyingPartyID,
    challenge,
    credentialIDs
}: UsePasskeyInput): Promise<Result<UsedPasskey, PasskeyFailure>> {
    if (!window.PublicKeyCredential) return fail('passkeys_unavailable');

    const used = await askBrowser(async () =>
        await navigator.credentials.get({
            publicKey: {
                rpId: relyingPartyID,
                challenge,
                allowCredentials: credentialIDs.map(id => ({ type: 'public-key', id })),
                userVerification: 'required',
                extensions: await requestPRF()
            }
        })
    );
    if (!used.ok) return used;

    const prfOutput = readPRFOutput(used.value);
    if (!prfOutput) return fail('prf_unsupported');
    const credentialID = new Uint8Array(used.value.rawId);
    const response = used.value.response as AuthenticatorAssertionResponse;
    return succeed({
        credentialID,
        prfOutput,
        assertion: {
            credentialID: encodeBase64URL(credentialID),
            clientDataJSON: encodeBase64URL(new Uint8Array(response.clientDataJSON)),
            authenticatorData: encodeBase64URL(new Uint8Array(response.authenticatorData)),
            signature: encodeBase64URL(new Uint8Array(response.signature))
        }
    });
}
