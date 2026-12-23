import { fail, succeed } from '@fiducy/core';
import { createRequestID, sendUserHalf } from '@fiducy/enclave-channel';

import { deleteTicket, readTicket, saveTicket } from './ticketStore.ts';
import type { OpenFiducyWindowInput, PageResult, WindowMessage } from './types.ts';

export { createRequestID, deleteTicket, readTicket, sendUserHalf };
export type { OpenFiducyWindowInput, PageResult, SavedTicket, WindowResult } from './types.ts';

const WINDOW_FEATURES = 'popup,width=440,height=640';
const CLOSED_CHECK_MILLISECONDS = 400;

export async function openFiducyWindow({
  windowURL,
  startSession
}: OpenFiducyWindowInput): Promise<PageResult> {
  const popup = window.open('about:blank', '_blank', WINDOW_FEATURES);
  if (!popup) return fail('popup_blocked');
  try {
    const sessionID = await startSession();
    const target = new URL(windowURL);
    target.hash = new URLSearchParams({ session: sessionID }).toString();
    const waiting = waitForWindow(popup, target.origin, sessionID);
    popup.location.replace(target.toString());
    const message = await waiting;
    if (!message) return fail('window_closed');
    const { type, sessionID: _, ...result } = message;
    await saveTicket(result);
    return succeed(result);
  } finally {
    popup.close();
  }
}

function waitForWindow(
  popup: Window,
  windowOrigin: string,
  sessionID: string
): Promise<WindowMessage | null> {
  return new Promise((resolve) => {
    const finish = (message: WindowMessage | null) => {
      clearInterval(timer);
      window.removeEventListener('message', receive);
      resolve(message);
    };
    const receive = ({ origin, source, data }: MessageEvent) => {
      if (origin !== windowOrigin || source !== popup) return;
      if (data?.type === 'fiducy:done' && data.sessionID === sessionID) finish(data);
    };
    const timer = setInterval(() => popup.closed && finish(null), CLOSED_CHECK_MILLISECONDS);
    window.addEventListener('message', receive);
  });
}
