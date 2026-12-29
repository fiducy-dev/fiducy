import { USER } from './settings.ts';
import type { LiveSettings } from './settings.ts';

type Item = Record<string, { S?: string; N?: string }>;

async function runAWS(...parts: string[]) {
  const child = Bun.spawn(['aws', ...parts, '--output', 'json'], {
    stdout: 'pipe',
    stderr: 'pipe'
  });
  const [output, problem, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited
  ]);
  return { isDone: code === 0, output, problem: problem.trim() };
}

export async function readTable(table: string): Promise<Item[]> {
  const { isDone, output, problem } = await runAWS('dynamodb', 'scan', '--table-name', table);
  if (!isDone) throw new Error(problem);
  return JSON.parse(output).Items;
}

export async function writeItem(table: string, item: Item) {
  const parts = ['dynamodb', 'put-item', '--table-name', table, '--item', JSON.stringify(item)];
  const { isDone, problem } = await runAWS(...parts);
  if (!isDone) throw new Error(problem);
}

export async function deleteItem(table: string, keyID: string) {
  const key = JSON.stringify({ keyID: { S: keyID } });
  const parts = ['dynamodb', 'delete-item', '--table-name', table, '--key', key];
  const { isDone, problem } = await runAWS(...parts);
  if (!isDone) throw new Error(problem);
}

export async function tryAdminDecrypt({ keyID }: LiveSettings, wrapped: string, recordID: string) {
  const file = `${process.env.TMPDIR ?? '/tmp'}/fiducy-live-wrapped`;
  await Bun.write(file, Buffer.from(wrapped, 'base64url'));
  const context = `fiducyAppID=${USER.appID},fiducyRecordID=${recordID}`;
  const input = ['--key-id', keyID, '--ciphertext-blob', `fileb://${file}`];
  return runAWS('kms', 'decrypt', ...input, '--encryption-context', context);
}

export async function tryPlantingSecret({ keyID }: LiveSettings, purpose: string) {
  const context = ['--encryption-context', `fiducyPurpose=${purpose}`];
  const key = ['--key-id', keyID];
  return Promise.all([
    runAWS('kms', 'encrypt', ...key, '--plaintext', 'AAAA', ...context),
    runAWS('kms', 'generate-data-key', ...key, '--key-spec', 'AES_256', ...context)
  ]);
}
