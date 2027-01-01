// V2.1 flow 095: follow a persistent warning from the bottom strip and the security banner, then acknowledge and resolve.
// Fleet readings come from the repo's fixture readers. The owner queue is a disposable file, and the program that closes
// a row is a small stand-in of this test written into the sandbox, so the real queue and its tool are never touched.
import { test, expect } from '@playwright/test';
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DESKTOP, world, shot, note, watch, overflow, join } from '../test/helpers/v21-phone-paths.js';

test.use({ channel: 'chrome', headless: true, ...DESKTOP });
const F = '095';
const FIX = fileURLToPath(new URL('../test/fixtures/fleet/', import.meta.url));

function seed(sb, at) {
  for (const f of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) copyFileSync(FIX + f, join(sb.work, f));
  const queue = join(sb.work, 'owner-queue.jsonl');
  const row = (id, ago, text) => JSON.stringify({ id, status: 'open', ts: Math.floor(Date.now() / 1000) - ago, by: 'lane-a-main', text });
  writeFileSync(queue, [row('sec-one', 7200, 'SECURITY: a test token was printed in a log'), row('sec-two', 3600, 'CREDENTIAL: rotate the test key')].join('\n') + '\n');
  // Closes a row the way the route asks for it: --file <queue> close <id> --answer <text> --if-version <v>. "sec-two" refuses.
  writeFileSync(join(sb.work, 'close-row.mjs'), [
    "import { appendFileSync, readFileSync } from 'node:fs';",
    "const a = process.argv.slice(2), file = a[1], id = a[3], answer = a[a.indexOf('--answer') + 1];",
    "appendFileSync(" + JSON.stringify(join(sb.work, 'close-calls.log')) + ", JSON.stringify(a) + '\\n');",
    "if (id === 'sec-two') process.exit(1);",
    "const row = readFileSync(file, 'utf8').trim().split('\\n').map(JSON.parse).filter(r => r.id === id).pop();",
    "appendFileSync(file, JSON.stringify({ ...row, status: 'closed', answer, closed_ts: Math.floor(Date.now() / 1000) }) + '\\n');",
  ].join('\n'));
  mkdirSync(join(sb.ws, 'docs/features/TEST-EXPORT'), { recursive: true });
  writeFileSync(join(sb.ws, 'docs/features/TEST-EXPORT/design.md'), '# Export header\n');
  writeFileSync(join(sb.ws, '.compose/data/active-build.json'), JSON.stringify({ featureCode: 'TEST-EXPORT', mode: 'feature', status: 'running', startedAt: new Date().toISOString(), flowId: 'test-flow-095', steps: [], currentStepId: 'execute' }));
  Object.assign(process.env, {
    STRATUM_STATE_ROOT: join(sb.work, 'flows'),
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(sb.work, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(sb.work, 'stratum.mjs'),
    COMPOSE_FLEET_CADENCE_SHADOW: join(sb.work, 'shadow.jsonl'),
    COMPOSE_FLEET_OWNER_QUEUE: join(sb.work, 'close-row.mjs'),
    COMPOSE_OWNER_QUEUE_FILE: queue,
  });
  at.queue = queue;
  at.calls = join(sb.work, 'close-calls.log');
}

test('bottom strip warnings lead to their place; security alert: acknowledge, return, resolve', async ({ page }) => {
  const at = {};
  const w = await world(F, sb => seed(sb, at), { phoneAccess: false });
  try {
    page.setDefaultTimeout(15_000);
    const queue = () => readFileSync(at.queue, 'utf8');
    const body = async () => (await page.locator('body').innerText()).replace(/\n+/g, ' | ');
    await page.goto(w.base + '/?view=tree');
    const seen = watch(page);
    const banner = page.getByTestId('security-banner');
    await expect(banner).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(3000);
    await shot(page, F, '1-warnings');
    note(F, 'banner', (await banner.innerText()).replace(/\n+/g, ' | '), 'overflow', String(await overflow(page)));
    const pills = page.locator('[id^="fleet:"]');
    await expect(pills.first()).toBeVisible({ timeout: 60_000 });
    note(F, 'fleet pills', (await pills.allInnerTexts()).map(t => t.replace(/\n+/g, ' ')));

    // Each fleet pill opens its own explanation, and Escape gives the focus back.
    for (let i = 0; i < await pills.count(); i++) {
      const pill = pills.nth(i);
      const id = await pill.getAttribute('id');
      await pill.focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1500);
      await shot(page, F, '2-pill-' + i);
      note(F, 'after pill ' + id, page.url().replace(w.base, ''), (await body()).slice(0, 1800));
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      note(F, 'after Escape focus', await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName));
      await page.goto(w.base + '/?view=tree');
      await expect(pills.first()).toBeVisible({ timeout: 60_000 });
    }

    // The running build in the strip leads to its feature.
    const build = page.getByRole('button', { name: /TEST-EXPORT/ }).last();
    note(F, 'strip buttons naming the feature', String(await page.getByRole('button', { name: /TEST-EXPORT/ }).count()));
    await build.click();
    await page.waitForTimeout(1500);
    await shot(page, F, '3-from-build-entry');
    note(F, 'after build entry', page.url().replace(w.base, ''), (await body()).slice(0, 1200));
    const all = page.getByTestId('ops-strip-all');
    if (await all.count()) { await all.click(); await page.waitForTimeout(1500); await shot(page, F, '4-all'); note(F, 'after All', page.url().replace(w.base, ''), (await body()).slice(0, 900)); }

    // Acknowledge: the banner folds, the row stays open, a reload does not bring it back.
    const before = queue();
    await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
    await page.getByTestId('security-banner-ack').focus();
    await page.keyboard.press('Enter');
    await expect(banner).toContainText('rotate the test key');
    await page.getByTestId('security-banner-ack').click();
    await expect(banner).toHaveCount(0);
    expect(queue()).toBe(before);
    await page.reload();
    await expect(page.locator('[id^="fleet:"]').first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(8000);
    await shot(page, F, '5-acknowledged-reloaded');
    note(F, 'after ack and reload: banner count', String(await banner.count()), (await body()).slice(0, 700));
    await expect(banner).toHaveCount(0);

    // A changed row comes back.
    const first = JSON.parse(before.split('\n')[0]);
    appendFileSync(at.queue, JSON.stringify({ ...first, text: 'SECURITY: the test token was also printed in a second log' }) + '\n');
    await expect(banner).toContainText('second log', { timeout: 90_000 });
    await shot(page, F, '6-changed-returns');

    // Resolve: empty is refused, Cancel writes nothing, Confirm closes that row only.
    await page.getByTestId('security-resolve').click();
    await expect(page.getByTestId('security-resolve-confirm')).toBeDisabled();
    await page.getByTestId('security-resolve-text').pressSequentially('revoked the test token');
    const open = queue();
    await page.getByTestId('security-resolve-cancel').click();
    await page.waitForTimeout(1000);
    expect(queue()).toBe(open);
    await page.getByTestId('security-resolve').click();
    await page.getByTestId('security-resolve-text').pressSequentially('revoked the test token');
    await shot(page, F, '7-resolve-form');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    note(F, 'Enter in the text box closed the row', String(queue() !== open));
    if (queue() === open) await page.getByTestId('security-resolve-confirm').click();
    await expect.poll(() => queue().includes('"status":"closed"'), { timeout: 30_000 }).toBe(true);
    await expect(banner, 'the resolved row is gone and the other one is acknowledged').toHaveCount(0, { timeout: 60_000 });
    await page.waitForTimeout(2000);
    await shot(page, F, '8-resolved');
    note(F, 'queue last line', queue().trim().split('\n').pop(), 'calls', readFileSync(at.calls, 'utf8'));

    // The second row returns once changed; its close fails and the page says it is still open.
    const second = JSON.parse(before.split('\n')[1]);
    appendFileSync(at.queue, JSON.stringify({ ...second, text: 'CREDENTIAL: rotate the test key today' }) + '\n');
    await expect(banner).toContainText('today', { timeout: 90_000 });
    await page.getByTestId('security-resolve').click();
    await page.getByTestId('security-resolve-text').fill('rotated it');
    await page.getByTestId('security-resolve-confirm').click();
    await expect(page.getByTestId('security-resolve-error')).toBeVisible({ timeout: 30_000 });
    await shot(page, F, '9-close-failed');
    note(F, 'failed close', await page.getByTestId('security-resolve-error').innerText(), 'writes', seen.writes, 'errors', seen.errors);
    await expect(banner).toContainText('rotate the test key today');
    expect(seen.errors).toEqual([]);
  } finally { await w.stop(); }
});
