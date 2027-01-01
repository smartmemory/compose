// The words typed into an ordinary question's reply box in the inbox drawer belong to the project and the question they were
// typed for. Two made-up projects on one throwaway server, one made-up owner queue. No agent, provider or live service.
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
  writeFileSync(queue, [row('sec-one', 7200, 'SECURITY: a test token was printed in a log'), row('q-format', 3600, 'Which export format should we use?'), row('q-day', 1800, 'Which day should the report go out?')].join('\n') + '\n');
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

const WORDS = 'use the spreadsheet export';
const OTHER = 'send it on Friday';
const parts = page => {
  const drawer = page.getByTestId('inbox-drawer');
  const row = text => drawer.locator('[data-testid=inbox-row]').filter({ hasText: text });
  const q = text => ({ row: row(text), box: row(text).getByTestId('notify-reply'), send: row(text).getByTestId('notify-send') });
  const one = q('export format'), two = q('report go out');
  const openDrawer = async () => { await page.getByTestId('security-banner-open').click(); await expect(one.box.or(one.row.getByTestId('notify-answered')).or(two.box).first()).toBeVisible(); };
  return { drawer, one, two, openDrawer };
};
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

test('reply: words come back with their project and question; closing the drawer still forgets them', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const { drawer, one, two, openDrawer } = parts(page);
    await openDrawer();
    await one.box.fill(WORDS);
    await expect(two.box, 'the other question has its own box').toHaveValue('');
    await shot(page, F, '5-reply-typed');
    await change(second);
    await there(banner);
    await openDrawer();
    await expect(one.box, 'the other project did not type anything').toHaveValue('');
    await one.box.fill('words of the other project');
    await change(first);
    await there(banner);
    await openDrawer();
    await shot(page, F, '6-reply-back');
    await expect(one.box).toHaveValue(WORDS, { timeout: 5000 });
    await expect(two.box).toHaveValue('');
    await change(second);
    await there(banner);
    await openDrawer();
    await expect(one.box).toHaveValue('words of the other project', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await openDrawer();
    await expect(one.box).toHaveValue('');
  });
});

test('reply: a refusal that arrives after the switch leaves the words to send again', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const { one, two, openDrawer } = parts(page);
    const send = await holdAnswer(page, { status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'the queue could not be written' }) });
    await openDrawer();
    await one.box.fill(WORDS);
    await one.send.click();
    await send.asked;
    await change(second);
    await there(banner);
    await send.release();
    await change(first);
    await there(banner);
    await openDrawer();
    await expect(one.box).toHaveValue(WORDS, { timeout: 5000 });
    await expect(one.row.getByTestId('notify-answer-line')).toContainText('the queue could not be written');
    await expect(one.send).toBeEnabled();
    await expect(two.box).toHaveValue('');
  });
});

test('reply: a late accepted answer does not touch the words typed for another question', async ({ page }) => {
  await desktop(page, async ({ first, second, change, banner }) => {
    const { one, two, openDrawer } = parts(page);
    const send = await holdAnswer(page);
    await openDrawer();
    await one.box.fill(WORDS);
    await one.send.click();
    await send.asked;
    await two.box.fill(OTHER);
    await change(second);
    await there(banner);
    await send.release();
    await change(first);
    await there(banner);
    await openDrawer();
    await expect(two.box).toHaveValue(OTHER, { timeout: 5000 });
    await expect(two.send).toBeEnabled();
    await shot(page, F, '7-reply-late-accept');
  });
});
