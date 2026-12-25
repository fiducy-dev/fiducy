import { describe, expect, it } from 'bun:test';

import {
    decodeBase64URL, decodeWrappedSecret, generateWrappingKey,
    encodeBase64URL, encodeWrappedSecret, unwrapUserShare, wrapUserShare
} from '../src';
import type { UserShareContext } from "../src";

const context: UserShareContext = { appID: 'app_1', userID: 'user_1', recordID: 'record_1' };

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
    return crypto.getRandomValues(new Uint8Array(length));
}

async function