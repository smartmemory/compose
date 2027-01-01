// V2.1 flow 112: the build page that is open when the connection drops. The running build is a seeded record; no agent runs.
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, PHONE, shot } from '../test/helpers/v21-phone-paths.js';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';

test.use({ channel: 'chrome', headless: true, ...PHONE });

test('phone Builds: the open build page stays when the connection drops', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  test.setTimeout(120_000); // the outage is held for 30 s
  const sb = makeSandbox('test-v21-112o');
  let app;
  try {
    mkdirSync(join(sb.ws, '.compose/data'), { recursive: true });
    writeFileSync(join(sb.ws, '.compose/data/active-build.json'), JSON.stringify({ featureCode: 'TEST-RUN', mode: 'feature', status: 'running', startedAt: new Date().toISOString(), flowId: 'test-flow-112', steps: [], currentStepId: 'execute' }));
    process.env.STRATUM_STATE_ROOT = join(sb.work, 'flows');
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/m');
    await page.getByTestId('mobile-nav-builds').tap();
    await page.getByTestId('mobile-build-card').getByText('TEST-RUN').tap();
    const detail = page.getByTestId('mobile-build-detail');
    await expect(detail).toBeVisible();
    await detail.getByTestId('mobile-build-detail-tab-log').tap();
    await page.context().setOffline(true);
    await page.waitForTimeout(6000);
    await shot(page, '112', 'offline-6s');
    await expect(detail, 'the build page that was open before the connection dropped').toBeVisible({ timeout: 2000 });
    await expect(detail).toContainText('Connection lost');
    await expect(detail, 'how old the state on the page is').toContainText(/read (less than a minute|\d+ minutes?) ago/);
    await page.waitForTimeout(24000);
    await shot(page, '112', 'offline-30s');
    await expect(detail).toContainText('Connection lost');
    await expect(detail.locator('.m-status-pill'), 'the state is marked as the last one read').toHaveText('Last reading: running');
    await expect(detail.getByTestId('mobile-build-detail-abort')).toBeDisabled();
    await detail.getByTestId('mobile-build-detail-close').tap();
    await expect(page.getByTestId('mobile-build-card').locator('.m-status-pill'), 'the same on the list').toHaveText('Last reading: running');
    await shot(page, '112', 'offline-list');
    await page.getByTestId('mobile-build-card').getByText('TEST-RUN').tap();
    await detail.getByTestId('mobile-build-detail-tab-log').tap();
    await page.context().setOffline(false);
    await expect(detail, 'the words go when the server was read again').not.toContainText('Connection lost', { timeout: 20000 });
    await expect(detail.locator('.m-status-pill'), 'read again, so no longer a last reading').toHaveText('running');
    await expect(detail.getByTestId('mobile-build-detail-tab-log'), 'the same tab is still chosen').toHaveAttribute('aria-pressed', 'true');
    await shot(page, '112', 'online');
  } finally { app?.stop(); sb.remove(); }
});
