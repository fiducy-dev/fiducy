import type { Result } from '@fiducy/core';
import type { EnclaveConnection, IssuedTicket, WindowSession } from '@fiducy/enclave-channel';
import type { WindowDependencies } from '@fiducy/user-share';

export interface OpenWindowInput extends EnclaveConnection {
  sessionID: string;
  relyingPartyID: string;
}

export interface FiducyWindow {
  connection: EnclaveConnection;
  session: WindowSession;
  dependencies: WindowDependencies;
}

export interface WindowResult extends IssuedTicket {
  recordID: string;
  handle: string | null;
}

export interface WindowMessage extends WindowResult {
  type: 'fiducy:done';
  sessionID: string;
}

export interface OpenFiducyWindowInput {
  windowURL: string;
  startSession: () => Promise<string>;
}

export type SavedTicket = Pick<WindowResult, 'recordID' | 'ticket' | 'ticketID' | 'expiresAt'>;

export type PageResult = Result<WindowResult, 'popup_blocked' | 'window_closed'>;

export interface WindowConfiguration {
  gatewayURL: string;
  enclavePCR0: string;
  enclavePCR16: string;
}

export type SectionName =
  | 'loading'
  | 'connect'
  | 'key'
  | 'unlock'
  | 'recover'
  | 'new-passkey'
  | 'code'
  | 'done'
  | 'stopped';
