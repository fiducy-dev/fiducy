let failures = 0;

export async function check(name: string, run: () => Promise<unknown>) {
  try {
    const detail = await run();
    console.log(`PASS  ${name}${detail === undefined ? '' : `  (${detail})`}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name}  ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function countFailures() {
  return failures;
}

export function expectEqual(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}

export function readCode(response: Response) {
  return response.headers.get('x-fiducy-error');
}

export function findMedian(values: number[]) {
  const sorted = [...values].sort((first, second) => first - second);
  return Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0);
}
