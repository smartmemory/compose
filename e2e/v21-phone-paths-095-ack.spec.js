// V2.1 flow 095: a security warning stays on the page until the server has the acknowledgement. The save request is the
// page's own; this test only holds it, answers it with a failure, or lets it through.
import { test, expect } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DESKTOP, world, shot, join } from '../test/helpers/v21-phone-paths.js';

test.use({ channel: 'chrome', headless: true, ...DESKTOP });
const FIX = fileURLToPath(new URL('../test/fixtures/fleet/', import.meta.url));

function seed(sb) {
  for (const f of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) copyFileSync(FIX + f, join(sb.work, f));
  const queue = join(sb.work, 'owner-queue.jsonl');
  writeFileSync(queue, JSON.stringify({ id: 'sec-one', status: 'open', ts: Math.floor(Date.now() / 1000) - 3600, by: 'lane-a-main', text: 'SECURITY: a test token was printed in a log' }) + '\n');
  Object.assign(process.env, {
    STRATUM_STATE_ROOT: join(sb.work, 'flows'),
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(sb.work, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(sb.work, 'stratum.mjs'),
    COMPOSE_FLEET_CADENCE_SHADOW: join(sb.work, 'shadow.jsonl'),
    COMPOSE_OWNER_QUEUE_FILE: queue,
  });
}

test('the warning stays while it is saved, after a failed save, and goes only once the server has it', async ({ page }) => {
  const w = await world('095-ack', seed, { phoneAccess: false });
  try {
    page.setDefaultTimeout(15_000);
    const banner = page.getByTestId('security-banner');
    const ack = page.getByTestId('security-banner-ack');
    let sent = 0;
    await page.route('**/api/notify/state', () => { sent += 1; }); // held: never reaches the server
    await page.goto(w.base + '/?view=tree');
    await expect(banner).toContainText('printed in a log', { timeout: 60_000 });

    await ack.click();
    await expect(ack).toHaveText('Saving…');
    await expect(ack).toBeDisabled();
    await expect(banner).toContainText('printed in a log');
    await ack.click({ force: true });
    await shot(page, '095-ack', '1-saving');
    expect(sent, 'one save for two presses').toBe(1);

    await page.reload(); // before the confirmation
    await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
    await expect(ack).toHaveText('Acknowledge');

    await page.unroute('**/api/notify/state');
    await page.route('**/api/notify/state', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'the list could not be written' }) }));
    await ack.click();
    await expect(page.getByTestId('security-ack-error')).toContainText('Acknowledgment not saved: the list could not be written');
    await expect(banner).toContainText('printed in a log');
    await expect(ack).toHaveText('Acknowledge');
    await expect(ack).toBeEnabled();
    await shot(page, '095-ack', '2-failed');

    await page.unroute('**/api/notify/state');
    await ack.click(); // try again
    await expect(banner).toHaveCount(0);
    await page.reload(); // after the confirmation
    await expect(page.locator('[id^="fleet:"]').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /4 alerts|alerts/ }).first()).toBeVisible({ timeout: 60_000 });
    await expect(banner).toHaveCount(0);
    await shot(page, '095-ack', '3-after-reload');
  } finally { await w.stop(); }
});
