import type { SectionName } from './types.ts';

const PROBLEMS: Record<string, string> = {
  user_cancelled: 'The passkey was cancelled. Try again.',
  passkeys_unavailable: 'Passkeys do not work in this browser.',
  prf_unsupported: 'This passkey can not lock keys. Use another one or a recovery code.',
  unknown_method: 'That does not unlock this key.',
  wrong_key_or_tampered: 'That does not unlock this key.',
  'key-service-unavailable': 'Fiducy could not reach its key service. Try again.'
};
const DEFAULT_PROBLEM = 'Something went wrong. Close this window and start again.';

export function findElement<Type extends HTMLElement = HTMLElement>(id: string): Type {
  const element = document.getElementById(id);
  if (!element) throw new Error(`The window has no ${id}`);
  return element as Type;
}

export function showSection(name: SectionName): void {
  for (const section of document.querySelectorAll('section')) section.hidden = section.id !== name;
  showProblem(null);
  findElement(name).querySelector<HTMLElement>('input:not([type=checkbox]), button')?.focus();
}

export function showProblem(error: string | null): void {
  const problem = findElement('problem');
  problem.hidden = error === null;
  problem.textContent = error === null ? '' : (PROBLEMS[error] ?? DEFAULT_PROBLEM);
}

export function nameApp(appName: string): void {
  for (const element of document.querySelectorAll('[data-app]')) element.textContent = appName;
}

export function onAction(id: string, action: () => Promise<string | null>): void {
  const element = findElement(id);
  const isForm = element instanceof HTMLFormElement;
  element.addEventListener(isForm ? 'submit' : 'click', async (event) => {
    event.preventDefault();
    showProblem(null);
    setBusy(true);
    try {
      showProblem(await action());
    } catch (error) {
      showProblem(error instanceof Error ? error.message : 'unknown');
    } finally {
      setBusy(false);
    }
  });
}

export function waitForClick(id: string): Promise<void> {
  const element = findElement<HTMLButtonElement>(id);
  element.disabled = false;
  return new Promise((resolve) => {
    element.addEventListener('click', () => resolve(), { once: true });
  });
}

function setBusy(isBusy: boolean): void {
  for (const button of document.querySelectorAll('button')) button.disabled = isBusy;
}
