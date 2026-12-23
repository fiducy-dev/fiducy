import { verifyGatewayWithRoot } from '../../core/src/attestation/gateway.ts';
import { runWindow } from '../src/app.ts';

declare const TEST_ROOT: string;

runWindow((input) => verifyGatewayWithRoot(input, TEST_ROOT));
