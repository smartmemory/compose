// Two real projects, one shared activity source. Each has work named TEST-1.
// A switch must not transfer the visit mark, selected work or product filters.
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { lastVisitKey, projectVisit } from '../src/components/cockpit/what/whatRules.js';

async function projects(page, check, { question = false } = {}) {
  const sb = makeSandbox('test-monitor-project-switch');
  const first = realpathSync(sb.ws);
  const second = join(dirname(first), 'test_studio');
  const a = join(first, 'ops/queues/build-units.json');
  const b = join(second, 'status/units.json');
  const save = (path, entries) => writeFileSync(path, JSON.stringify({ units: Object.fromEntries(entries.map(
    ([id, title, at]) => [id, { title, state: 'landed', landed_at: new Date(at).toISOString() }])) }));
  const start = Date.now() - 60000;
  const original = ['TEST-1', 'Publish report', start];
  const token = randomUUID(); // switching a project needs one, and this server is the test's own
  const env = { COMPOSE_PROCESS_QUEUES_DIR: dirname(a), COMPOSE_PROCESS_EXTRA: 'studio=' + b,
    COMPOSE_API_TOKEN: token, VITE_COMPOSE_API_TOKEN: token };
  const before = new Map([...Object.keys(env), 'COMPOSE_FLEET_OWNER_QUEUE'].map(k => [k, process.env[k]]));
  const faults = [];
  let server, ui;
  try {
    for (const path of [dirname(a), dirname(b), join(second, '.compose')]) mkdirSync(path, { recursive: true });
    copyFileSync(join(first, '.compose/compose.json'), join(second, '.compose/compose.json'));
    save(a, [original]);
    save(b, [['TEST-1', 'Render video', start]]);
    if (question) {
      const queue = join(first, 'ops/coordination/owner-queue.jsonl');
      mkdirSync(dirname(queue), { recursive: true });
      writeFileSync(queue, JSON.stringify({ ts: Math.floor(start / 1000), id: 'test-date', by: 'test_agent',
        unit: 'TEST-1', status: 'open', text: 'QUESTION: Which report date?' }) + '\n');
      // The reply box needs an answer script on the host. This test brings its own: it only refuses, and no test sends.
      env.COMPOSE_FLEET_OWNER_QUEUE = join(first, 'ops/owner_queue.py');
      writeFileSync(env.COMPOSE_FLEET_OWNER_QUEUE, "raise SystemExit('test stand-in: writes no answer')\n");
    }
    Object.assign(process.env, env);
    const taken = new Set();
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    const base = ui?.base ?? server.base;
    const button = page.locator('[data-testid=project-btn]:visible').first();
    const change = async root => {
      await button.click();
      const input = page.getByTestId('project-input');
      await input.fill(root);
      const switching = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/switch' && r.request().method() === 'POST');
      await input.press('Enter');
      expect(await (await switching).json()).toMatchObject({ ok: true, targetRoot: root });
      await expect(button).toHaveAttribute('title', root, { timeout: 20000 });
    };
    const mark = root => page.evaluate(key => localStorage.getItem(key), lastVisitKey(projectVisit(root)));
    const land = () => save(a, [original, ['TEST-2', 'Sign the report', Date.now()]]);
    page.on('pageerror', e => faults.push(e.message));
    await check({ first, second, change, base, mark, land, localQuestion() {
      const path = join(second, '.compose/data/records.json');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify({ records: [{ kind: 'ask', state: 'open', title: 'Which sound file?', text: 'Which sound file?',
        id: 'TEST-SOUND', keys: { unit: 'TEST-1' }, transitions: [{ at: new Date().toISOString(), by: 'test_editor' }] }] }));
    } });
    expect(faults).toEqual([]);
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
}

test('switching projects preserves separate visits and a new landing while away', async ({ page }) => {
  await projects(page, async ({ first, second, change, base, mark, land }) => {
    const news = page.getByRole('region', { name: 'Project landings' });
    await page.goto(base + '/?view=dashboard');
    await expect(news).toContainText('Publish report', { timeout: 30000 });
    await expect(news).not.toContainText('Render video');
    expect(await mark(first)).toBeNull();
    expect(await mark(second)).toBeNull();
    await change(second);
    await expect(news).toContainText('Render video');
    await expect(news).not.toContainText('Publish report');
    expect(Number(await mark(first))).toBeGreaterThan(0);
    const seen = await mark(first);
    expect(await mark(second)).toBeNull();
    land();
    await change(first);
    await expect(news).toContainText('1 landed since your last visit');
    await expect(news).toContainText('Sign the report');
    await expect(news).not.toContainText('Render video');
    expect(await mark(first)).toBe(seen);
    expect(Number(await mark(second))).toBeGreaterThan(0);
    const other = await mark(second);
    await page.reload();
    await expect(news).toContainText('0 landed since your last visit');
    expect(await mark(second)).toBe(other);
  });
});

test('explicitly switching a filtered Monitor opens the new project without selecting the same ID', async ({ page }) => {
  await projects(page, async ({ first, second, change, base }) => {
    const area = page.getByRole('region', { name: 'Project activity' });
    await page.goto(base + '/?view=first');
    const period = area.getByRole('combobox', { name: 'Monitor period' });
    await expect(period).toBeVisible({ timeout: 30000 });
    const reading = page.locator('.pm-scope .reading-project');
    await expect(reading).toHaveText('Project ws');
    await period.selectOption('7');
    await area.locator('button.mon-row').filter({ hasText: 'Publish report' }).click();
    const selection = page.url();
    expect(new URL(selection).searchParams.has('monitorRecord')).toBe(true);
    await change(second);
    await expect(area).toBeVisible();
    await expect(reading).toHaveText('Project test_studio');
    await expect(area).toContainText('Render video');
    await expect(area).toContainText('The workflow feed belongs to a different project.');
    await expect(area.getByRole('button', { name: 'Flow', exact: true })).toHaveCount(0);
    await expect(area.locator('button.mon-row[aria-expanded="true"]')).toHaveCount(0);
    await expect(area).not.toContainText('Publish report');
    expect([...new URL(page.url()).searchParams.keys()].filter(k => k.startsWith('monitor'))).toEqual([]);
    // Back can request the saved record but cannot switch projects by itself.
    await page.goBack();
    await expect(page).toHaveURL(selection);
    await expect(page.locator('[data-testid=project-btn]:visible').first()).toHaveAttribute('title', second);
    await expect(page.getByRole('alert').filter({ hasText: 'outside the current project' })).toBeVisible();
    await expect(area).toHaveCount(0);
    await page.goForward();
    await expect(area).toContainText('Render video');
    await page.goBack();
    await page.getByRole('button', { name: 'Open original project' }).press('Enter');
    await expect(page.locator('[data-testid=project-btn]:visible').first()).toHaveAttribute('title', first);
    await expect(page).toHaveURL(selection);
    await expect(area.locator('button.mon-row[aria-expanded="true"]')).toContainText('Publish report');
    await expect(period).toHaveValue('7');
    await expect(area.getByRole('button', { name: 'Flow', exact: true })).toBeVisible();
    await expect(area.locator('button.mon-row[aria-expanded="true"]')).toBeFocused();
    await expect(area).toContainText('Publish report');
    await expect(area).not.toContainText('Render video');
  });
});

test('a second Monitor tab keeps its own project, records and period on refresh', async ({ page }) => {
  await projects(page, async ({ first, second, change, base }) => {
    await page.goto(base + '/?view=first');
    const area = page.getByRole('region', { name: 'Project activity' });
    await expect(area).toContainText('Publish report', { timeout: 30000 });
    const other = await page.context().newPage();
    try {
      await other.goto(base + '/?view=first');
      const panel = other.getByRole('region', { name: 'Project activity' });
      const dates = panel.getByRole('combobox', { name: 'Monitor period' });
      await expect(dates).toBeVisible({ timeout: 30000 });
      await dates.selectOption('7');
      await panel.locator('button.mon-row').filter({ hasText: 'Publish report' }).click();
      const selection = other.url();
      await page.bringToFront();
      await change(second);
      await expect(area).toContainText('Render video');
      await other.bringToFront();
      const feed = other.waitForResponse(r => new URL(r.url()).pathname === '/api/units/index');
      await other.getByRole('button', { name: 'Refresh data' }).click();
      const response = await feed;
      expect(response.request().headers()['x-compose-workspace-id']).toBe(new URL(selection).searchParams.get('monitorWorkspace'));
      expect((await response.json()).projectLanes).toEqual(['build']);
      await expect(other.locator('[data-testid=project-btn]:visible').first()).toHaveAttribute('title', first);
      await expect(other).toHaveURL(selection);
      await expect(dates).toHaveValue('7');
      await expect(panel.locator('button.mon-row[aria-expanded="true"]')).toContainText('Publish report');
      await expect(panel).not.toContainText('Render video');
      await expect(area).toContainText('Render video');
      await expect(area).not.toContainText('Publish report');
    } finally { await other.close(); }
  });
});

test('a question in the previous project is not a personal decision in the new one', async ({ page }) => {
  await projects(page, async ({ first, second, change, base, localQuestion }) => {
    const summary = page.getByTestId('monitor-personal');
    const pending = page.getByTestId('overview-nav-review').filter({ hasText: 'Decisions waiting' });
    await page.goto(base + '/?view=first');
    await expect(summary).toContainText(/Needs you\s*1/, { timeout: 20000 });
    await expect(pending.first()).toContainText('1');
    await change(second);
    await expect(page.getByRole('region', { name: 'Project activity' })).toContainText('Render video');
    await expect(summary).toContainText('1 question in another project');
    await expect(summary).not.toContainText('Needs you');
    await expect(summary).not.toContainText('awaiting your decision');
    await expect(pending).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Projects', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Project landings' })).toContainText('Render video');
    await expect(pending).toHaveCount(0);
    localQuestion();
    await page.reload();
    await expect(pending.first()).toContainText('1');
    await page.getByRole('navigation', { name: 'Operations' }).getByRole('button', { name: 'Monitor' }).click();
    await expect(summary).toContainText(/Needs you\s*1/);
    await expect(summary).toContainText('1 question in another project');
    await summary.click();
    await expect(page.getByText('Which sound file?', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Which report date/).first()).toBeVisible();
    const requests = page.getByTestId('waiting-on-you').getByRole('article');
    await expect(requests).toHaveCount(2);
    await expect(page.getByTestId('waiting-on-you').getByRole('heading', { level: 2 })).toHaveText('Questions 1 here · 1 elsewhere');
    await expect(requests.first()).toContainText('This project');
    await expect(requests.first()).toContainText('Which sound file?');
    await expect(requests.last()).toContainText('Another project');
    await expect(requests.last()).toContainText('Which report date?');
    // Both refer to TEST-1. A source citation still works, but a bare ID
    // cannot open either task safely. Only the local lane can supply a title.
    await expect(requests.first().getByTestId('ask-facts')).toContainText('Render video (TEST-1)');
    await expect(requests.first()).not.toContainText('Publish report');
    await expect(requests.last().getByTestId('ask-facts')).toContainText('TEST-1');
    await expect(requests.last()).not.toContainText('Render video');
    await expect(requests.getByTestId('ask-facts').getByRole('button')).toHaveCount(0);
    await expect(requests.last().getByRole('textbox')).toBeDisabled();
    await expect(requests.last().getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await expect(requests.last().locator('.decision-action :enabled')).toHaveCount(0);
    await expect(requests.last().getByRole('button', { name: 'Source of: Which report date?' })).toBeEnabled();
    await page.getByRole('navigation', { name: 'Operations' }).getByRole('button', { name: 'Monitor' }).click();
    await change(first);
    await expect(summary).toContainText(/Needs you\s*1/);
  }, { question: true });
});
