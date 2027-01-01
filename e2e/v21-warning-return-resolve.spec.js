// The words typed into a warning's "Resolved…" form belong to the project and the warning they were typed for. Two made-up
// projects on one throwaway server, one made-up owner queue. No agent, provider or live service.
import { test, expect } from '@playwright/test';
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESKTOP, world, shot, join } from '../test/helpers/v21-phone-paths.js';

const FIX = fileURLToPath(new URL('../test/fixtures/fleet/', import.meta.url));
const F = 'warning-return';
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
    await page.goto(w.base + '/?view=tree');
    const banner = page.getByTestId('security-banner');
    await expect(banner).toContainText('printed in a log', { timeout: 60_000 });
    await check({ w, ...at, change, banner });
  } finally { await w.stop(); }
}

test.use(DESKTOP);

const WORDS = 'rotated the test token';
const form = page => ({
  open: page.getByTestId('security-resolve'), box: page.getByTestId('security-resolve-form'),
  text: page.getByTestId('security-resolve-text'), confirm: page.getByTestId('security-resolve-confirm'),
});
// The reply is held until the page has moved on, then answered as the test says.
async function holdAnswer(page, reply) {
  let release, seen;
  const gate = new Promise(r => { release = r; });
  const asked = new Promise(r => { seen = r; });
  await page.route('**/api/fleet/owner-answer', async route => { seen(); await gate; await (reply ? route.fulfill(reply) : route.continue()); });
  return { asked, async release() {
    const answered = page.waitForResponse('**/api/fleet/owner-answer');
    release();
    await answered;
    await page.waitForTimeout(1000);
  } };
}
const there = async banner => expect(banner).toContainText('printed in a log', { timeout: 60_000 });

test('banner: typed words come back with their project, and stay out of the other one', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const f = form(page);
    await f.open.click();
    await f.text.fill(WORDS);
    await shot(page, F, '1-banner-typed');
    await change(second);
    await there(banner);
    await expect(f.box, 'the other project did not type anything').toHaveCount(0);
    await f.open.click();
    await expect(f.text).toHaveValue('');
    await f.text.fill('words of the other project');
    await change(first);
    await there(banner);
    await shot(page, F, '2-banner-back');
    await expect(f.text).toHaveValue(WORDS, { timeout: 5000 });
    await change(second);
    await there(banner);
    await expect(f.text).toHaveValue('words of the other project', { timeout: 5000 });
    // Cancel forgets them, in this project only.
    await page.getByTestId('security-resolve-cancel').click();
    await change(first);
    await there(banner);
    await expect(f.text).toHaveValue(WORDS, { timeout: 5000 });
    await page.getByTestId('security-resolve-cancel').click();
    await change(second);
    await there(banner);
    await change(first);
    await there(banner);
    await expect(f.box).toHaveCount(0);
    await f.open.click();
    await expect(f.text).toHaveValue('');
  });
});

test('banner: a refusal that arrives after the switch leaves the words to send again', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const f = form(page);
    const send = await holdAnswer(page, { status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'the queue could not be written' }) });
    await f.open.click();
    await f.text.fill(WORDS);
    await f.confirm.click();
    await send.asked;
    await change(second);
    await there(banner);
    await send.release();
    await change(first);
    await there(banner);
    await expect(f.text).toHaveValue(WORDS, { timeout: 5000 });
    await expect(page.getByTestId('security-resolve-error')).toContainText('the queue could not be written');
    await expect(f.confirm).toBeEnabled();
  });
});

test('banner: an accepted answer drops only the words it sent, never those for the next warning', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const f = form(page);
    const send = await holdAnswer(page);
    await f.open.click();
    await f.text.fill(WORDS);
    await f.confirm.click();
    await send.asked;
    // The first warning is acknowledged, so the next one takes the banner while the reply is still out.
    await page.getByTestId('security-banner-ack').click();
    await expect(banner).toContainText('rotate the test key', { timeout: 30_000 });
    await f.open.click();
    await f.text.fill('words for the second warning');
    await send.release();
    await expect(f.text).toHaveValue('words for the second warning');
    await change(second);
    await expect(banner).toContainText('rotate the test key', { timeout: 60_000 });
    await change(first);
    await expect(banner).toContainText('rotate the test key', { timeout: 60_000 });
    await expect(f.text).toHaveValue('words for the second warning', { timeout: 5000 });
  });
});

test('inbox drawer: typed words come back with their project; closing the drawer still forgets them', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const drawer = page.getByTestId('inbox-drawer');
    const row = drawer.locator('[data-testid=inbox-row]').filter({ hasText: 'printed in a log' });
    const resolve = row.locator('[data-action=resolve]');
    const text = row.getByTestId('security-resolve-text');
    const openDrawer = async () => { await page.getByTestId('security-banner-open').click(); await expect(row).toBeVisible(); };
    await openDrawer();
    await resolve.click();
    await text.fill(WORDS);
    await shot(page, F, '3-drawer-typed');
    await change(second);
    await there(banner);
    await openDrawer();
    await expect(text, 'the other project did not type anything').toHaveCount(0);
    await page.keyboard.press('Escape');
    await change(first);
    await there(banner);
    await openDrawer();
    await shot(page, F, '4-drawer-back');
    await expect(text).toHaveValue(WORDS, { timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await openDrawer();
    await expect(text).toHaveCount(0);
  });
});
