export { decodeCBOR } from './cbor.ts';
export { checkGateway } from './checkGateway.ts';
export { encodeUserDataNonce, measureConfidentialSpaceImage } from './confidentialSpace.ts';
export { AWS_NITRO_ROOT_FINGERPRINT, CONFIDENTIAL_SPACE_AUDIENCE } from './constants.ts';
export { CONFIDENTIAL_SPACE_ATTESTATION_FORMAT, NITRO_ATTESTATION_FORMAT } from './constants.ts';
export { CONFIDENTIAL_SPACE_CONFIG_VARIABLE } from './constants.ts';
export { encodeCBOR } from './encodeCBOR.ts';
export { verifyGatewayAttestation } from './gateway.ts';
export { isPCR, normalizePCR, parsePCRList } from './pcr.ts';
export {
  decideAttestation,
  describeAttestationError,
  describeRefusedAttestation
} from './policy.ts';
export { describeSkippedAttestation, isLocalGateway } from './policy.ts';
export { verifyNitroAttestation } from './verifyAttestation.ts';

export type { AttestationDocument, AttestationFormat } from './types.ts';
export type { AttestationDecision, AttestationError, AttestationPolicyInput } from './types.ts';
export type { CBORValue, FetchAttestation, GatewayAttestationError } from './types.ts';
export type { VerifiedAttestation, VerifyAttestationInput, VerifyGatewayInput } from './types.ts';
export type { GatewayCheck, GatewayCheckInput, VerifyNitroAttestationInput } from './types.ts';
