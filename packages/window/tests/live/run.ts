import { registerAppKey, sendAppHalfWithoutPrompt } from '@fiducy/app-share';
import { createEnclaveKeySource, createRequestID, sendUserHalf } from '@fiducy/enclave-channel';
import { chromium } from 'playwright';

import { createBrowserUser } from './browserUser.ts';
import { check, countFailures, expectEqual, findMedian, readCode } from './checks.ts';
import { startLiveApp } from './liveApp.ts';
import { API_KEY, USER, readSettings } from './settings.ts';
import { checkStorage, checkSwappedAppKey, deleteRecord } from './storageChecks.ts';

const WARM_CALLS = 10;
const RECOVERY_USER_ID = 'user_recovery';

const settings = await readSettings();
const { gatewayURL, gatewayToken, appSecret } = settings;
const hasAWS = settings.keyID !== '';
const app = await startLiveApp(settings);
const browser = await chromium.launch({ channel: process.env.FIDUCY_LIVE_TEST_BROWSER });
const user = await createBrowserUser(browser);
let recordID = '';
let ticket = '';
let ticketID = '';

function registerCurrentKey() {
  return registerAppKey({ gatewayURL, appID: USER.appID, appSecret, keyring: app.readKeyring() });
}

async function askAndExpectAnswer() {
  const answer = await user.ask(recordID);
  if (!answer.text.includes('Hello')) throw new Error(answer.error ?? answer.text);
  return answer;
}

async function measureRoundTrip() {
  const startedAt = performance.now();
  await (await fetch(`${gatewayURL}/health`)).text();
  return performance.now() - startedAt;
}

await check('Transit: the attested image and config are accepted', async () => {
  const key = await app.connection.enclaveKeys.read();
  if (!key.ok) throw new Error(key.error);
});
await check('Transit: any other image is refused', async () => {
  const { enclavePCR16 } = settings;
  const enclavePCR0 = 'cd'.repeat(48);
  const other = await createEnclaveKeySource({ gatewayURL, enclavePCR0, enclavePCR16 }).read();
  expectEqual(other.ok, false);
});
await check('Rotation: nothing connects before the owner approves the app key', async () => {
  expectEqual(readCode(await app.requestSession(null)), 'app-key-not-approved');
});
await check('Rotation: the app proves its key and the owner approves once', async () => {
  const registered = await registerCurrentKey();
  if (!registered.ok) throw new Error(registered.error);
  expectEqual(registered.value.status, 'pending');
  const approved = await fetch(`${gatewayURL}/apps/${USER.appID}/key`, {
    method: 'POST',
    headers: { authorization: `Bearer ${gatewayToken}` },
    body: JSON.stringify({ fingerprint: registered.value.fingerprint })
  });
  expectEqual(approved.status, 200);
});
await check('Friction: connect a key with a passkey', async () => {
  const startedAt = performance.now();
  ({ recordID, ticket, ticketID } = await user.connect(true));
  return `${Math.round(performance.now() - startedAt)} ms`;
});
await check('Friction: the first call', async () => {
  return `${Math.round((await askAndExpectAnswer()).milliseconds)} ms`;
});
await check('Friction: warm calls', async () => {
  const calls: Awaited<ReturnType<typeof askAndExpectAnswer>>[] = [];
  const roundTrips: number[] = [];
  for (let count = 0; count < WARM_CALLS; count += 1) {
    calls.push(await askAndExpectAnswer());
    roundTrips.push(await measureRoundTrip());
  }
  const total = findMedian(calls.map(({ milliseconds }) => milliseconds));
  const page = findMedian(calls.map(({ pageMilliseconds }) => pageMilliseconds));
  const server = findMedian(calls.map(({ serverMilliseconds }) => serverMilliseconds));
  const roundTrip = findMedian(roundTrips);
  return `median ${total} ms, page half ${page}, app half ${server}, round trip ${roundTrip}`;
});
await check('Transit: no API key, ticket or prompt readable in the traffic', async () => {
  const traffic = [...user.requests, ...app.received].join('');
  for (const secret of [API_KEY, ticket, 'Private question']) {
    expectEqual(traffic.includes(secret), false);
  }
});
await check('Use: the app server alone cannot make a call', async () => {
  const alone = await sendAppHalfWithoutPrompt(app.createAppInput(createRequestID()));
  expectEqual(readCode(alone), 'half-missing');
});
await check('Use: the page alone cannot make a call, and its request ID works once', async () => {
  const input = { ticket, requestID: createRequestID(), call: null };
  expectEqual(readCode(await sendUserHalf(app.connection, input)), 'half-missing');
  expectEqual(readCode(await sendUserHalf(app.connection, input)), 'request-id-used');
});
if (hasAWS) await checkStorage(settings, recordID, ticket);
await check('Rotation: the app changes its share secret without the user', async () => {
  await app.changeShareSecret();
  const registered = await registerCurrentKey();
  expectEqual(registered.ok && registered.value.status, 'approved');
  await app.forgetOldSecret();
  await askAndExpectAnswer();
});
if (hasAWS) await checkSwappedAppKey(settings, app);

const restartCommand = process.env.FIDUCY_LIVE_TEST_RESTART;
if (restartCommand) {
  await check('Recovery: a new enclave opens the same key with the same ticket', async () => {
    const restarting = Bun.spawn(['bash', '-c', restartCommand], { stdout: 'ignore' });
    expectEqual(await restarting.exited, 0);
    return `${Math.round((await askAndExpectAnswer()).milliseconds)} ms`;
  });
}

await check('Revocation: a revoked ticket stops at once', async () => {
  await askAndExpectAnswer();
  const revoked = await fetch(`${gatewayURL}/tickets/${ticketID}`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${appSecret}` }
  });
  expectEqual(revoked.status, 200);
  expectEqual((await user.ask(recordID)).error, 'ticket-revoked');
});
await check('Recovery: a new device gets back in with the recovery code', async () => {
  app.changeUser(RECOVERY_USER_ID);
  const newUser = await createBrowserUser(browser);
  const connected = await newUser.connect(false);
  await newUser.recoverOnNewDevice(connected.recoveryCode);
  const answer = await newUser.ask(connected.recordID);
  await newUser.close();
  if (!answer.text.includes('Hello')) throw new Error(answer.error ?? answer.text);
});
if (hasAWS) {
  await check('Revocation: deleting the Fiducy share leaves nothing to open', async () => {
    await deleteRecord(settings, recordID);
    const isGone = await deleteRecord(settings, recordID).then(
      () => false,
      () => true
    );
    expectEqual(isGone, true);
  });
}

await browser.close();
await app.stop();
const failures = countFailures();
console.log(failures === 0 ? 'ALL PASSED' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
