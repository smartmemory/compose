// COMP-V21-1 fleet paths 076b: a Day unit panel gives the Cadence board row or says why it cannot.
// Run: ../packaged env COMPOSE_CADENCE_UI_DIR=<cadence>/ui npx playwright test --config e2e/playwright.config.js e2e/v21-fleet-paths-board.spec.js
// The page must have been built with the same COMPOSE_CADENCE_UI_DIR.
import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { stage, shot, put } from '../test/helpers/v21-fleet-paths.js';
import { programs, liveFixture } from '../test/helpers/v21-fleet-paths-live.js';

async function dayPanel(page, env, body) {
  const jobs = await programs();
  const at = await stage('fp076r', (sb) => ({ ...liveFixture(sb.ws, jobs), ...env(sb) }));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(at.base);
    await expect(page.getByRole('button', { name: '7 records' })).toBeVisible(); // first screen settled, see 076c
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    const day = page.getByTestId('day-view');
    await day.getByRole('button', { name: 'Live work', exact: true }).click();
    await day.getByLabel(/, END-1, lane forge,/).click();
    const panel = page.getByTestId('look-panel');
    await expect(panel).toContainText('job: j1');
    await body(panel);
  } finally { at.stop(); jobs.stop(); }
}

// The board reads the queue folder named here, never this machine's. Its lane files are an object with a `units` list.
const board = (rows) => (sb) => {
  const ops = join(sb.ws, 'board');
  put(join(ops, 'queues', 'forge-units.json'), { units: rows });
  return { CADENCE_UI_OPS_ROOT: ops };
};
const onBoard = [{ id: 'END-1', title: 'Job ended cleanly', state: 'authoring', dispatched_at: new Date(Date.now() - 3_600_000).toISOString() }];

test('076b a row the board has: the link is offered and opens it', async ({ page }) => {
  await dayPanel(page, board(onBoard), async (panel) => {
    const link = panel.getByTestId('look-open-board');
    await expect(link).toBeVisible();
    await expect(panel.getByTestId('unit-record-board-why')).toHaveCount(0);
    await link.scrollIntoViewIfNeeded();
    await shot(page, '076b-board-link');
    await link.click();
    await expect(page).toHaveURL(/view=cadence/);
    await expect(page.getByText('Job ended cleanly').first()).toBeVisible();
    await shot(page, '076b-board-opened');
  });
});

test('076b no board row: no link, and the reason', async ({ page }) => {
  await dayPanel(page, board([]), async (panel) => {
    const why = panel.getByTestId('unit-record-board-why');
    await expect(why).toBeVisible();
    await expect(panel.getByTestId('look-open-board')).toHaveCount(0);
    await why.scrollIntoViewIfNeeded();
    console.log('reason shown:', await why.innerText());
    await shot(page, '076b-reason');
  });
});
