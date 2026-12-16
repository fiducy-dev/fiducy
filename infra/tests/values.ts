export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const toList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

export const onlyEntry = <Entry>(entries: Entry[], label: string): Entry => {
  const [entry] = entries;
  if (entries.length !== 1 || entry === undefined) {
    throw new Error(`Expected one ${label}, found ${entries.length}`);
  }
  return entry;
};

export const readChild = (node: unknown, key: string): unknown => {
  if (Array.isArray(node)) {
    return node[Number(key)];
  }
  return isRecord(node) ? node[key] : undefined;
};

export const readOnlyEntry = (value: unknown, label: string): unknown => {
  if (!Array.isArray(value)) {
    throw new Error(`Expected a list of ${label}, found ${typeof value}`);
  }
  return onlyEntry<unknown>(value, label);
};
