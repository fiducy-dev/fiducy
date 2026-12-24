import { describe, expect, it } from 'bun:test';

import { GetParameterCommand } from '@aws-sdk/client-ssm';

import { encodeCBOR } from '@fiducy/core/attestation';

import { fetchEnclaveConfig, measureEnclaveConfig, parseEnclaveConfig } from '../src/enclaveConfig';
import { createSecureModuleRequest, readAttestationDocument } from '../src/nsm';

import type { ParameterSender } from '../src/types';

const HOST_SCRIPT = `${import.meta.dir}/../../../infra/aws/parent/host.sh`;
const CONFIG = {
  controlPlaneURL: 'https://dashboard.example.com',
  gatewayTokenCiphertext: 'AQICAHh...',
  keysTable: 'fiducy-keys',
  kmsKeyID: 'arn:aws:kms:us-east-1:111122223333:key/test',
  publicHost: 'gateway.example.com',
  region: 'us-east-1'
};

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

async function writeConfigOnHost(settings: Record<string, string>): Promise<string> {
  const script = await Bun.file(HOST_SCRIPT).text();
  const [writeFunction] = /^write_enclave_config\(\) \{\n[\s\S]*?^\}$/m.exec(script) ?? [];
  if (!writeFunction) throw new Error('host.sh has no write_enclave_config');
  const command = `set -euo pipefail\n${writeFunction}\nwrite_enclave_config "$1" | cat`;
  const host = Bun.spawn(['bash', '-c', command, 'host.sh', CONFIG.gatewayTokenCiphertext], {
    env: {
      PATH: process.env.PATH,
      CONTROL_PLANE_URL: CONFIG.controlPlaneURL,
      FIDUCY_KEYS_TABLE: CONFIG.keysTable,
      FIDUCY_KMS_KEY_ID: CONFIG.kmsKeyID,
      GATEWAY_HOST: CONFIG.publicHost,
      AWS_REGION: CONFIG.region,
      ENCLAVE_CONFIG_FILE: '/dev/stdout',
      ...settings
    }
  });
  const written = await new Response(host.stdout).text();
  if ((await host.exited) !== 0) throw new Error('write_enclave_config failed');
  return written;
}

describe('enclave config', () => {
  it('accepts a complete config', () => {
    expect(parseEnclaveConfig(JSON.stringify(CONFIG))).toEqual(CONFIG);
  });

  it('accepts the settings for three shares, and refuses them empty', () => {
    const config = { ...CONFIG, vaultTable: 'vault', windowOrigin: 'https://vault.example.com' };
    expect(parseEnclaveConfig(JSON.stringify(config))).toEqual(config);
    expect(() => parseEnclaveConfig(JSON.stringify({ ...config, vaultTable: '' }))).toThrow(
      'needs vaultTable'
    );
  });

  it('is written by host.sh with only the six fields when three shares are off', async () => {
    const written = await writeConfigOnHost({ FIDUCY_VAULT_TABLE: 'vault' });
    expect(written).toBe(JSON.stringify(CONFIG));
    const windowOrigin = 'https://vault.example.com';
    const withWindow = await writeConfigOnHost({
      FIDUCY_VAULT_TABLE: 'vault',
      FIDUCY_WINDOW_ORIGIN: windowOrigin
    });
    expect(withWindow).toBe(JSON.stringify({ ...CONFIG, vaultTable: 'vault', windowOrigin }));
  });

  it('refuses missing, empty and unknown fields', () => {
    const { region: _region, ...missing } = CONFIG;
    expect(() => parseEnclaveConfig(JSON.stringify(missing))).toThrow('needs region');
    expect(() => parseEnclaveConfig(JSON.stringify({ ...CONFIG, keysTable: '' }))).toThrow(
      'needs keysTable'
    );
    expect(() => parseEnclaveConfig(JSON.stringify({ ...CONFIG, extra: 'x' }))).toThrow(
      'unknown field extra'
    );
    expect(() => parseEnclaveConfig('[]')).toThrow('JSON object');
  });

  it('measures PCR16 the way host.sh computes it with openssl', () => {
    const { expectedPCR } = measureEnclaveConfig('{"a":"b"}');
    expect(toHex(expectedPCR)).toBe(
      '32b7b2476091838990400adadf9d5488b5f42f5890dea0454fe122702ba333eb6c3fb317400334f23af356740984191f'
    );
  });

  it('reads the config from Parameter Store', async () => {
    const client: ParameterSender = {
      send: async (command) => {
        expect(command).toBeInstanceOf(GetParameterCommand);
        expect(command.input.Name).toBe('/fiducy/enclave-config');
        return { Parameter: { Value: '{"a":"b"}' }, $metadata: {} };
      }
    };
    expect(await fetchEnclaveConfig(client, '/fiducy/enclave-config')).toBe('{"a":"b"}');
  });
});

describe('secure module requests', () => {
  it('encode like the NSM driver expects', () => {
    expect(toHex(encodeCBOR(createSecureModuleRequest('LockPCR', [['index', 16]])))).toBe(
      'a1674c6f636b504352a165696e64657810'
    );
    expect(toHex(encodeCBOR('LockPCR'))).toBe('674c6f636b504352');
    const data = new Uint8Array(48).fill(1);
    const request = createSecureModuleRequest('ExtendPCR', [
      ['index', 16],
      ['data', data]
    ]);
    const encoded = encodeCBOR(request);
    expect(toHex(encoded.slice(0, 26))).toBe(
      'a169457874656e64504352a265696e6465781064646174615830'
    );
    expect(encoded.slice(26)).toEqual(data);
  });
});

describe('asking the secure module for an attestation', () => {
  it('reads the document and refuses an error', () => {
    const document = new Uint8Array([1, 2, 3]);
    const response = createSecureModuleRequest('Attestation', [['document', document]]);
    expect(readAttestationDocument(encodeCBOR(response))).toEqual(document);
    const refused = encodeCBOR(new Map([['Error', 'InvalidArgument']]));
    expect(() => readAttestationDocument(refused)).toThrow('no attestation');
  });
});
