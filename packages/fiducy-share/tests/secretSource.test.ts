import { describe, expect, it } from 'bun:test';

import { DecryptCommand } from '@aws-sdk/client-kms';
import type { GenerateDataKeyWithoutPlaintextCommand } from '@aws-sdk/client-kms';

import { createKMSSecretSource, createLocalSecretSource } from '../src';
import type { KMSSender } from '../src';

const SECRET = new Uint8Array(32).fill(7);
const PURPOSE = 'app-key-check';

describe('a secret nobody has seen', () => {
  it('is made by KMS without showing it, and opened for the same purpose', async () => {
    const commands: (DecryptCommand | GenerateDataKeyWithoutPlaintextCommand)[] = [];
    const send = async (command: DecryptCommand | GenerateDataKeyWithoutPlaintextCommand) => {
      commands.push(command);
      return command instanceof DecryptCommand
        ? { Plaintext: SECRET }
        : { CiphertextBlob: new Uint8Array([1, 2, 3]) };
    };
    const source = createKMSSecretSource({ send } as unknown as KMSSender, 'key', PURPOSE);
    expect(await source.open(await source.create())).toEqual({ ok: true, value: SECRET });
    expect(commands.map((command) => command.constructor.name)).toEqual([
      'GenerateDataKeyWithoutPlaintextCommand',
      'DecryptCommand'
    ]);
    for (const { input } of commands) {
      expect(input.EncryptionContext).toEqual({ fiducyPurpose: PURPOSE });
    }
  });

  it('does not open for another purpose', async () => {
    const wrapped = await createLocalSecretSource(SECRET.slice(), PURPOSE).create();
    const other = await createLocalSecretSource(SECRET.slice(), 'other').open(wrapped);
    expect(other).toEqual({ ok: false, error: 'wrong_key_or_tampered' });
  });
});
