import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { chromium } from 'playwright';

import { SAMPLE_API_KEY } from '@fiducy/testing';
import { startGatewayHarness } from './harness';
import { startHostPage } from './hostPage';

import type { Browser, Frame, Page } from 'playwright';
import type { AppRegistration } from '../src/types';

const spacedNameApp: AppRegistration = {
  appID: 'app_widewords',
  name: 'Northwind Research Assistant for Enterprise Knowledge Teams and Partner Agencies',
  appSecret: 'app_sk_widewords_4Lz5Ub2Qw8Ym1Kp',
  monthlyRequestLimitPerKey: 100,
  allowedOrigins: []
};

const unbrokenNameApp: AppRegistration = {
  ...spacedNameApp,
  appID: 'app_unbroken',
  name: 'NorthwindResearchAssistantForEnterpriseKnowledgeTeamsAndPartnerAgenciesWorldwide',
  allowedOrigins: []
};

const WIDTH_CASES = [spacedNameApp, unbrokenNameApp].flatMap((app) =>
  [320, 360].map((width) => ({ app, width }))
);

let harness: Awaited<ReturnType<typeof startGatewayHarness>>;
let browser: Browser;

beforeAll(async () => {
  harness = await startGatewayHarness([spacedNameApp, unbrokenNameApp]);
  browser = await chromium.launch();
}, 30000);

afterAll(async () => {
  await browser.close();
  harness.stop();
});

async function measureDocumentOverflow(frame: Frame) {
  const overflow: unknown = await frame.evaluate(
    'document.documentElement.scrollWidth - window.innerWidth'
  );
  if (typeof overflow !== 'number') throw new Error('The widget page did not report its width');
  return overflow;
}

async function measureOverflow(page: Page, width: number) {
  const frame = page.frames().find((candidate) => candidate.url().includes('/widget'));
  if (!frame) throw new Error('The widget frame did not load');
  const frameBox = await page.locator('iframe').boundingBox();
  if (!frameBox) throw new Error('The widget frame has no layout box');
  return {
    frameOverflow: Math.max(0, frameBox.x + frameBox.width - width),
    widgetOverflow: Math.max(0, await measureDocumentOverflow(frame))
  };
}

async function openWidget(app: AppRegistration, width: number) {
  const hostPage = await startHostPage(harness.gatewayURL, app.appID);
  app.allowedOrigins.splice(0, app.allowedOrigins.length, hostPage.hostURL);
  const page = await browser.newPage({ viewport: { width, height: 640 } });
  await page.goto(hostPage.hostURL);
  const widget = page.frameLocator('iframe');
  await widget.getByLabel('Your API key').waitFor();
  return { page, widget, hostPage };
}

describe('the key widget on a narrow phone', () => {
  for (const { app, width } of WIDTH_CASES) {
    it(`fits ${width} px before and after saving a key in ${app.appID}`, async () => {
      const { page, widget, hostPage } = await openWidget(app, width);
      const beforeSaving = await measureOverflow(page, width);
      await widget.getByLabel('Your API key').fill(SAMPLE_API_KEY);
      await widget.getByRole('button', { name: 'Save key' }).click();
      await page.locator('#result', { hasText: /^kh_/ }).waitFor();
      const afterSaving = await measureOverflow(page, width);
      await page.close();
      hostPage.server.stop(true);

      expect({ beforeSaving, afterSaving }).toEqual({
        beforeSaving: { frameOverflow: 0, widgetOverflow: 0 },
        afterSaving: { frameOverflow: 0, widgetOverflow: 0 }
      });
    });
  }
});
