// V2.1 flow 103, one step on its own: the activity row of a file in a deep folder must still name the file.
import { test, expect } from '@playwright/test';
import { DESKTOP, world, shot, note, join } from '../test/helpers/v21-phone-paths.js';

test.use({ channel: 'chrome', headless: true, ...DESKTOP });
const F = '103';

test('activity on a file with a long path names the file', async ({ page }) => {
  const w = await world(F, undefined, { phoneAccess: false });
  try {
    page.setDefaultTimeout(15_000);
    await page.goto(w.base + '/?view=tree');
    await page.getByTestId('panel-agents').click();
    const panel = page.getByTestId('room-panel');
    await expect(panel).toBeVisible();
    await page.waitForTimeout(2000);
    const send = async file_path => {
      const r = await w.api('/api/agent/activity', { method: 'POST', body: JSON.stringify({ tool: 'Read', input: { file_path }, session_id: 'test-session-103p' }) });
      expect(r.status).toBe(200);
    };
    await send('/work/ws/short-name.js');
    await expect(panel).toContainText('short-name.js');
    const long = '/Users/someone/projects/customer-billing-platform/packages/statement-service/src/exports/overnight/balances/export-header.js';
    await send(long);
    await page.waitForTimeout(2000);
    await shot(page, F, '6-long-path');
    note(F, 'long path length ' + long.length, (await panel.innerText()).replace(/\n+/g, ' | '));
    await expect(panel, 'the file of the latest activity').toContainText('export-header.js', { timeout: 3000 });
  } finally { await w.stop(); }
});
