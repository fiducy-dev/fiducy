import type { Result } from '@fiducy/core';
import { createEnclaveKeySource } from '@fiducy/enclave-channel';
import { addPasskey, openVault, openWithPasskey, openWithRecoveryCode } from '@fiducy/user-share';
import { prepareVault, rememberDevice } from '@fiducy/user-share';
import type { OpenedVault, PreparedVault } from '@fiducy/user-share';

import { finishConnecting, finishUnlocking, handToPage, openWindowSession } from './flow.ts';
import type { FiducyWindow, OpenWindowInput, WindowConfiguration, WindowResult } from './types.ts';
import { findElement, nameApp, onAction, showSection, waitForClick } from './view.ts';

export async function runWindow(
  verifyAttestation?: Parameters<typeof createEnclaveKeySource>[0]['verifyAttestation']
): Promise<void> {
  try {
    const fiducyWindow = await openWindowSession(readInput(verifyAttestation));
    if (!fiducyWindow.ok) throw new Error(fiducyWindow.error);
    nameApp(fiducyWindow.value.session.appName);
    if (fiducyWindow.value.session.recordID) startUnlocking(fiducyWindow.value);
    else startConnecting(fiducyWindow.value);
  } catch (error) {
    console.error(error);
    showSection('stopped');
  }
}

function readInput(
  verifyAttestation: Parameters<typeof createEnclaveKeySource>[0]['verifyAttestation']
): OpenWindowInput {
  const configuration = JSON.parse(findElement('configuration').textContent ?? '');
  const { gatewayURL, enclavePCR0, enclavePCR16 } = configuration as WindowConfiguration;
  const sessionID = new URLSearchParams(location.hash.slice(1)).get('session') ?? '';
  history.replaceState(null, '', location.pathname);
  const attestation = { gatewayURL, enclavePCR0, enclavePCR16, verifyAttestation };
  const enclaveKeys = createEnclaveKeySource(attestation);
  return { gatewayURL, enclaveKeys, sessionID, relyingPartyID: location.hostname };
}

function startConnecting(fiducyWindow: FiducyWindow): void {
  let prepared: PreparedVault | null = null;
  onAction('prepare', async () => {
    const result = await prepareVault(fiducyWindow.dependencies);
    if (!result.ok) return result.error;
    prepared = result.value;
    showSection('key');
    return null;
  });
  onAction('key-form', async () => {
    if (!prepared) return 'unknown';
    const { recoveryCode } = prepared;
    const provider = findElement<HTMLSelectElement>('provider').value;
    const input = findElement<HTMLInputElement>('api-key');
    const apiKey = input.value.trim();
    input.value = '';
    const result = await finishConnecting(fiducyWindow, prepared, provider, apiKey);
    if (result.ok && recoveryCode) await showRecoveryCode(recoveryCode);
    return finish(fiducyWindow, result);
  });
  showSection('connect');
}

function startUnlocking(fiducyWindow: FiducyWindow): void {
  const { dependencies, session } = fiducyWindow;
  onAction('use-passkey', async () => {
    const challenge = await dependencies.vault.createChallenge();
    const isRemembering = findElement<HTMLInputElement>('remember').checked;
    const open = isRemembering ? openWithPasskey : openVault;
    const opened = await open(dependencies, challenge, session.recordID);
    if (!opened.ok) return opened.error;
    if (isRemembering) await rememberDevice(dependencies, opened.value);
    return finish(fiducyWindow, await finishUnlocking(fiducyWindow, opened.value));
  });
  onAction('lost', async () => {
    showSection('recover');
    return null;
  });
  onAction('recovery-form', async () => {
    const code = findElement<HTMLInputElement>('recovery-code').value;
    const opened = await openWithRecoveryCode(dependencies, code, session.recordID);
    if (!opened.ok) return opened.error;
    offerPasskey(fiducyWindow, opened.value);
    return null;
  });
  showSection('unlock');
}

function offerPasskey(fiducyWindow: FiducyWindow, opened: OpenedVault): void {
  const unlock = async () => finish(fiducyWindow, await finishUnlocking(fiducyWindow, opened));
  onAction('add-passkey', async () => {
    const added = await addPasskey(fiducyWindow.dependencies, opened);
    return added.ok ? unlock() : added.error;
  });
  onAction('skip-passkey', unlock);
  showSection('new-passkey');
}

async function showRecoveryCode(recoveryCode: string): Promise<void> {
  findElement('new-code').textContent = recoveryCode;
  showSection('code');
  await waitForClick('code-saved');
}

function finish(fiducyWindow: FiducyWindow, result: Result<WindowResult, string>): string | null {
  if (!result.ok) return result.error;
  handToPage(fiducyWindow, result.value);
  showSection('done');
  return null;
}
