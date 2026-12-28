import type { WindowConfiguration } from './types.ts';
import { renderWindowHTML } from './windowHTML.ts';
import { createWindowHeaders } from './windowHeaders.ts';

const PCR_PATTERN = /^[0-9a-f]{96}$/;

export function readWindowConfiguration(
  environment: Record<string, string | undefined>
): WindowConfiguration {
  const gatewayURL = environment.FIDUCY_GATEWAY_URL ?? '';
  const enclavePCR0 = environment.FIDUCY_ENCLAVE_PCR0 ?? '';
  const enclavePCR16 = environment.FIDUCY_ENCLAVE_PCR16 ?? '';
  if (!gatewayURL.startsWith('https://')) throw new Error('Set FIDUCY_GATEWAY_URL to an https URL');
  if (!PCR_PATTERN.test(enclavePCR0) || !PCR_PATTERN.test(enclavePCR16)) {
    throw new Error(
      'Set FIDUCY_ENCLAVE_PCR0 and FIDUCY_ENCLAVE_PCR16 to the values pin.sh printed'
    );
  }
  return { gatewayURL, enclavePCR0, enclavePCR16 };
}

export async function buildWindowSite(configuration: WindowConfiguration, directory: string) {
  const built = await Bun.build({
    entrypoints: [`${import.meta.dir}/entry.ts`],
    target: 'browser',
    conditions: ['bun'],
    minify: true
  });
  const [script] = built.outputs;
  if (!built.success || !script) throw new Error('The window script did not build');
  const headers = await createWindowHeaders(configuration);
  const routing = { version: 3, routes: [{ src: '/.*', headers, continue: true }] };
  await Promise.all([
    Bun.write(`${directory}/static/window.js`, script),
    Bun.write(`${directory}/static/index.html`, renderWindowHTML(configuration, '/window.js')),
    Bun.write(`${directory}/config.json`, JSON.stringify(routing, null, 2))
  ]);
}
