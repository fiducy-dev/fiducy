import { readFileSync } from 'node:fs';

const CONTROL_PLANE_PORT = 9100;
const APPS_FILE = process.env.FIDUCY_LIVE_TEST_APPS ?? '/app/apps.json';

const apps = JSON.parse(readFileSync(APPS_FILE, 'utf8'));
Bun.serve({
  port: CONTROL_PLANE_PORT,
  hostname: '127.0.0.1',
  fetch: () => Response.json({ data: apps, message: 'Apps of the live test' })
});

await import('../../../../apps/gateway/src/server.ts');
