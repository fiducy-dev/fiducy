import {
  deleteItem,
  readTable,
  tryAdminDecrypt,
  tryPlantingSecret,
  writeItem
} from './awsChecks.ts';
import { check, expectEqual, readCode } from './checks.ts';
import type { startLiveApp } from './liveApp.ts';
import { API_KEY, USER } from './settings.ts';
import type { LiveSettings } from './settings.ts';

type LiveApp = Awaited<ReturnType<typeof startLiveApp>>;

async function findRecord({ recordsTable }: LiveSettings, recordID: string) {
  const name = JSON.stringify(['record', USER.appID, USER.userID, recordID]);
  const record = (await readTable(recordsTable)).find(({ keyID }) => keyID?.S === name);
  if (!record?.value?.S) throw new Error('No record in the table');
  return { name, content: JSON.parse(record.value.S) };
}

export async function checkStorage(settings: LiveSettings, recordID: string, ticket: string) {
  const { recordsTable, vaultTable } = settings;
  await check('Storage: the real tables hold no API key or ticket in the open', async () => {
    const items = [...(await readTable(recordsTable)), ...(await readTable(vaultTable))];
    const text = JSON.stringify(items);
    for (const secret of [API_KEY, ticket]) expectEqual(text.includes(secret), false);
    return `${items.length} items`;
  });
  await check('Storage: an AWS admin cannot unlock the Fiducy share', async () => {
    const { content } = await findRecord(settings, recordID);
    const tried = await tryAdminDecrypt(settings, content.wrappedFiducyShare, recordID);
    expectEqual(tried.isDone, false);
    if (!tried.problem.includes('explicit deny')) throw new Error(tried.problem);
  });
  await check('Storage: an AWS admin cannot plant a secret of the enclave', async () => {
    const attempts = ['app-key-check', 'ticket-key'].map((purpose) =>
      tryPlantingSecret(settings, purpose)
    );
    for (const { isDone, problem } of (await Promise.all(attempts)).flat()) {
      expectEqual(isDone, false);
      if (!problem.includes('explicit deny')) throw new Error(problem);
    }
  });
}

export async function checkSwappedAppKey({ recordsTable }: LiveSettings, app: LiveApp) {
  await check('Storage: an app key changed in the real table connects nothing', async () => {
    const name = JSON.stringify(['app-key-approved', USER.appID]);
    const original = (await readTable(recordsTable)).find(({ keyID }) => keyID?.S === name);
    if (!original?.value?.S) throw new Error('No approved key in the table');
    const content = JSON.parse(original.value.S);
    content.appKey.savedAt += 1;
    await writeItem(recordsTable, { ...original, value: { S: JSON.stringify(content) } });
    const refused = await app.requestSession(null);
    await writeItem(recordsTable, original);
    expectEqual(readCode(refused), 'app-key-not-approved');
    expectEqual((await app.requestSession(null)).status, 200);
  });
}

export async function deleteRecord(settings: LiveSettings, recordID: string) {
  const { name } = await findRecord(settings, recordID);
  await deleteItem(settings.recordsTable, name);
}
