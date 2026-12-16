export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function readStoredHandle(payload: unknown): string {
  const handle = isRecord(payload) && isRecord(payload.data) ? payload.data.handle : null;
  if (typeof handle !== 'string') throw new Error('The gateway answered without a key handle');
  return handle;
}
