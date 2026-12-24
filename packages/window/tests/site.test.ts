import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

import { buildWindowSite, readWindowConfiguration } from '../src/site.ts';

const PCR0 = 'a'.repeat(96);
const PCR16 = 'b'.repeat(96);
const ENVIRONMENT = {
  FIDUCY_GATEWAY_URL: 'https://gateway.example',
  FIDUCY_ENCLAVE_PCR0: PCR0,
  FIDUCY_ENCLAVE_PCR16: PCR16
};

const directories: string[] = [];
afterEach(() => Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true }))));

describe('building the window site', () => {
  it('writes the page with the pinned enclave and no way to frame it', async () => {
    const directory = await mkdtemp(`${tmpdir()}/window-`);
    directories.push(directory);
    await buildWindowSite(readWindowConfiguration(ENVIRONMENT), directory);
    const page = await Bun.file(`${directory}/static/index.html`).text();
    expect(page).toContain(PCR0);
    expect(page).toContain(PCR16);
    expect(await Bun.file(`${directory}/static/window.js`).exists()).toBe(true);
    const { routes } = await Bun.file(`${directory}/config.json`).json();
    const styles = /<style>(.*)<\/style>/s.exec(page)?.[1] ?? '';
    const styleHash = new Bun.CryptoHasher('sha256').update(styles).digest('base64');
    expect(routes[0].headers['content-security-policy'].split('; ')).toEqual([
      "default-src 'none'",
      "script-src 'self'",
      `style-src 'sha256-${styleHash}'`,
      'connect-src https://gateway.example',
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'"
    ]);
  });

  it('refuses to build without an https gateway and both pinned values', () => {
    const refuse = (change: Record<string, string>) =>
      expect(() => readWindowConfiguration({ ...ENVIRONMENT, ...change })).toThrow('Set FIDUCY');
    refuse({ FIDUCY_GATEWAY_URL: 'http://gateway.example' });
    refuse({ FIDUCY_ENCLAVE_PCR0: '' });
    refuse({ FIDUCY_ENCLAVE_PCR16: 'none' });
  });
});
