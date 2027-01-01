// V2.1 flows 095 and 112 across a project switch. Two made-up projects on one throwaway server. The security warnings
// come from one owner queue for the whole computer; builds belong to their project. No agent, provider or live service.
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESKTOP, PHONE, world, shot, join } from '../test/helpers/v21-phone-paths.js';

const FIX = fileURLToPath(new URL('../test/fixtures/fleet/', import.meta.url));
const F = '095-switch';
test.use({ channel: 'chrome', headless: true });

const build = (root, featureCode) => {
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  writeFileSync(join(root, '.compose/data/active-build.json'), JSON.stringify({ featureCode, mode: 'feature', status: 'running', startedAt: new Date().toISOString(), flowId: 'test-flow-' + featureCode, steps: [], currentStepId: 'execute' }));
};

function seed(sb, at) {
  for (const f of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) copyFileSync(FIX + f, join(sb.work, f));
  const queue = join(sb.work, 'owner-queue.jsonl');
  const row = (id, ago, text) => JSON.stringify({ id, status: 'open', ts: Math.floor(Date.now() / 1000) - ago, by: 'lane-a-main', text });
  writeFileSync(queue, [row('sec-one', 7200, 'SECURITY: a test token was printed in a log'), row('sec-two', 3600, 'CREDENTIAL: rotate the test key')].join('\n') + '\n');
  writeFileSync(join(sb.work, 'close-row.mjs'), [
    "import { appendFileSync, readFileSync } from 'node:fs';",
    "const a = process.argv.slice(2), file = a[1], id = a[3], answer = a[a.indexOf('--answer') + 1];",
    "const row = readFileSync(file, 'utf8').trim().split('\\n').map(JSON.parse).filter(r => r.id === id).pop();",
    "appendFileSync(file, JSON.stringify({ ...row, status: 'closed', answer, closed_ts: Math.floor(Date.now() / 1000) }) + '\\n');",
  ].join('\n'));
  at.first = realpathSync(sb.ws);
  at.second = join(dirname(at.first), 'test_studio');
  mkdirSync(join(at.second, '.compose'), { recursive: true });
  copyFileSync(join(at.first, '.compose/compose.json'), join(at.second, '.compose/compose.json'));
  build(at.first, 'TEST-EXPORT');
  build(at.second, 'TEST-OTHER');
  Object.assign(process.env, {
    STRATUM_STATE_ROOT: join(sb.work, 'flows'),
    COMPOSE_FLEET_PYTHON: process.execPath,
    COMPOSE_FLEET_SM_STATUS: join(sb.work, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(sb.work, 'stratum.mjs'),
    COMPOSE_FLEET_CADENCE_SHADOW: join(sb.work, 'shadow.jsonl'),
    COMPOSE_FLEET_OWNER_QUEUE: join(sb.work, 'close-row.mjs'),
    COMPOSE_OWNER_QUEUE_FILE: queue,
  });
}

async function desktop(page, check) {
  const at = {};
  const w = await world(F, sb => seed(sb, at), { phoneAccess: false });
  try {
    page.setDefaultTimeout(15_000);
    const button = page.locator('[data-testid=project-btn]:visible').first();
    const change = async root => {
      await button.click();
      const input = page.getByTestId('project-input');
      await input.fill(root);
      await input.press('Enter');
      await expect(button).toHaveAttribute('title', root, { timeout: 20_000 });
    };
    // The server does not see the request until the page has moved on.
    const hold = async url => {
      let release, seen;
      const gate = new Promise(r => { release = r; });
      const asked = new Promise(r => { seen = r; });
      await page.route(url, async route => { seen(); await gate; await route.continue(); });
      return { asked, async release() {
        const answered = page.waitForResponse(url);
        release();
        expect((await answered).status()).toBe(200);
        await page.waitForTimeout(1000);
      } };
    };
    await page.goto(w.base + '/?view=tree');
    const banner = page.getByTestId('security-banner');
    await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
    await check({ w, ...at, change, hold, banner });
  } finally { await w.stop(); }
}

test.describe('desktop', () => {
  test.use(DESKTOP);

  test('an acknowledgement answered after the switch is not reported as lost', async ({ page }) => {
    await desktop(page, async ({ second, change, hold, banner }) => {
      const save = await hold('**/api/notify/state');
      await page.getByTestId('security-banner-ack').click();
      await save.asked;
      await change(second);
      await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
      await expect(page.getByTestId('security-banner-ack')).toHaveText('Saving…');
      await shot(page, F, '1-saving-in-other');
      await save.release();
      await shot(page, F, '2-answered');
      await expect(page.getByTestId('security-ack-error'), 'the server saved it, so nothing says it did not').toHaveCount(0, { timeout: 1 });
      await expect(banner, 'that warning is acknowledged for the whole computer; the next one takes its place').toContainText('rotate the test key', { timeout: 3000 });
      await page.reload();
      await expect(banner).toContainText('rotate the test key', { timeout: 60_000 });
      await expect(banner).not.toContainText('+1 more');
    });
  });

  test('a Resolved answer that arrives after the switch is not reported as not sent', async ({ page }) => {
    await desktop(page, async ({ second, change, hold, banner }) => {
      const send = await hold('**/api/fleet/owner-answer');
      await page.getByTestId('security-resolve').click();
      await page.getByTestId('security-resolve-text').fill('rotated the test token');
      await page.getByTestId('security-resolve-confirm').click();
      await send.asked;
      await change(second);
      await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
      await send.release();
      // The switch closed the form; the person opens it again to see what came of it.
      await page.getByTestId('security-resolve').click();
      await expect(page.getByTestId('security-resolve-form')).toBeVisible();
      await shot(page, F, '3-resolve-answered');
      await expect(page.getByTestId('security-resolve-error'), 'the server closed it').toHaveCount(0, { timeout: 1 });
      await expect(banner, 'only the other warning is left').toContainText('rotate the test key', { timeout: 30_000 });
    });
  });

  test('while saving, the banner and the inbox drawer say so, in both projects; a failure is said in both', async ({ page }) => {
    await desktop(page, async ({ second, change, banner }) => {
      let release;
      const gate = new Promise(r => { release = r; });
      await page.route('**/api/notify/state', async route => { await gate; await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'the list could not be written' }) }); });
      await page.getByTestId('security-banner-open').click();
      const drawer = page.getByTestId('inbox-drawer');
      const row = drawer.locator('[data-testid=inbox-row]').filter({ hasText: 'printed in a log' });
      await row.locator('[data-action=ack]').click();
      const both = async text => {
        await expect(page.getByTestId('security-banner-ack')).toHaveText(text);
        await expect(row.locator('[data-action=ack]')).toHaveText(text);
      };
      await both('Saving…');
      await shot(page, F, '4-drawer-saving');
      await page.keyboard.press('Escape');
      await change(second);
      await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
      await page.getByTestId('security-banner-open').click();
      await both('Saving…');
      release();
      await both('Acknowledge');
      await expect(page.getByTestId('security-ack-error')).toContainText('the list could not be written');
      await expect(row.getByTestId('notify-write-error')).toContainText('the list could not be written');
      await shot(page, F, '5-drawer-failed');
    });
  });
});

test.describe('phone', () => {
  test.use(PHONE);

  test('an open build reading stays with its project until the person asks for the other one', async ({ page }) => {
    const at = {};
    const w = await world('112-switch', sb => seed(sb, at), { phoneAccess: false });
    try {
      page.setDefaultTimeout(15_000);
      await page.goto(w.base + '/m');
      await page.getByTestId('mobile-nav-builds').tap();
      const cards = page.getByTestId('mobile-build-card');
      await cards.getByText('TEST-EXPORT').tap();
      const detail = page.getByTestId('mobile-build-detail');
      await expect(detail).toContainText('TEST-EXPORT');
      expect((await w.api('/api/project/switch', { method: 'POST', body: JSON.stringify({ path: at.second }) })).status).toBe(200);
      const notice = page.getByTestId('project-elsewhere');
      await expect(notice).toContainText('test_studio', { timeout: 20_000 });
      await expect(detail).toContainText('TEST-EXPORT');
      await expect(page.getByText('TEST-OTHER')).toHaveCount(0);
      await page.context().setOffline(true);
      await expect(detail.locator('.m-status-pill')).toHaveText('Last reading: running', { timeout: 30_000 });
      await shot(page, '112-switch', '1-offline-own-project');
      await page.context().setOffline(false);
      await expect(detail.locator('.m-status-pill')).toHaveText('running', { timeout: 30_000 });
      await expect(detail).toContainText('TEST-EXPORT');
      await expect(page.getByText('TEST-OTHER')).toHaveCount(0);
      await detail.getByTestId('mobile-build-detail-close').tap();
      await notice.getByRole('button', { name: 'Show test_studio' }).tap();
      await expect(cards.getByText('TEST-OTHER')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('TEST-EXPORT')).toHaveCount(0);
      await expect(page.getByText('Last reading')).toHaveCount(0);
      await shot(page, '112-switch', '2-other-project');
    } finally { await w.stop(); }
  });
});
