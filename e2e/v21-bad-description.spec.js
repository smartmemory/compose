// V2.1 107: a work item whose description is not text. An old stored record is read safely and never rewritten; new
// input that is not text is refused. Real server and built page, throwaway project, nothing mocked.
import { test, expect } from '@playwright/test';
import { intakeWorld, SHOTS } from '../test/helpers/v21-intake-paths.js';

test.use({ channel: 'chrome', headless: true });
const FILE = '.compose/data/vision-state.json';
const OLD = { text: 'quarterly numbers' };
// A throwaway word for this sandbox server only: editing an item asks for one.
process.env.COMPOSE_API_TOKEN = 'test-token';
const AUTH = { 'x-compose-token': 'test-token' };
const record = (id, title, description, type = 'feature') => ({ id, type, title, description, status: 'planned', phase: 'planning',
  confidence: 0, files: [], position: { x: 100, y: 100 }, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' });
const seed = project => project.put(FILE, JSON.stringify({ connections: [], gates: [], items: [
  record('plain', 'Export a report', 'plain words'), record('old', 'Import a list', OLD), record('ask', 'Choose a format', OLD, 'decision')] }));
const stored = (w, id) => JSON.parse(w.text(FILE)).items.find(item => item.id === id);
const crashed = page => page.getByRole('alert').filter({ hasText: /panel crashed/i });

async function within(body) {
  const w = await intakeWorld('test-intake', seed);
  try { await body(w); } finally { await w.stop(); }
}

test('107a the computer search draws over an old record and finds its words', ({ page }) => within(async (w) => {
  await page.goto(w.base + '/?view=tree');
  await expect(page.getByText('Export a report').first()).toBeVisible({ timeout: 60_000 });
  await page.getByPlaceholder(/search/i).first().fill('quarterly');
  await expect(page.getByText('Import a list').first()).toBeVisible();
  await expect(crashed(page)).toHaveCount(0);
  await expect(page.getByText('Export a report')).toHaveCount(0);
  await page.screenshot({ path: SHOTS + '/107a-computer-search.png' });
  await page.getByText('Import a list').first().click();
  await expect(page.getByText(/quarterly numbers/).first()).toBeVisible();
  await page.screenshot({ path: SHOTS + '/107a-computer-item.png' });
  expect(stored(w, 'old').description).toEqual(OLD);
}));

test('107b the phone search draws over an old record', ({ browser }) => within(async (w) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await page.goto(w.base + '/m/roadmap');
    await expect(page.getByText('Export a report').first()).toBeVisible({ timeout: 60_000 });
    await page.getByPlaceholder(/search/i).first().fill('quarterly');
    await expect(page.getByText('Import a list').first()).toBeVisible();
    await expect(page.getByText('Export a report')).toHaveCount(0);
    await page.screenshot({ path: SHOTS + '/107b-phone-search.png' });
    expect(stored(w, 'old').description).toEqual(OLD);
  } finally { await context.close(); }
}));

test('107c new input that is not text is refused and changes nothing', ({ request }) => within(async (w) => {
  const before = stored(w, 'plain');
  const items = JSON.parse(w.text(FILE)).items.length;
  const posted = await request.post(w.base + '/api/vision/items', { headers: AUTH, data: { type: 'feature', title: 'Bad', description: { text: 'x' } } });
  expect([posted.status(), (await posted.json()).code]).toEqual([400, 'DescriptionNotText']);
  for (const description of [{ text: 'x' }, ['x'], 7, false]) {
    const patched = await request.patch(w.base + '/api/vision/items/plain', { headers: AUTH, data: { description } });
    expect([patched.status(), (await patched.json()).code]).toEqual([400, 'DescriptionNotText']);
  }
  expect(stored(w, 'plain')).toEqual(before);
  expect(JSON.parse(w.text(FILE)).items.length).toBe(items);
}));

test('107d an unrelated save leaves the old description as it was stored', ({ request }) => within(async (w) => {
  const echo = JSON.stringify(OLD);
  for (const data of [{ priority: 'P1' }, { status: 'complete', description: echo, was: { status: 'planned', description: echo } }]) {
    const answer = await request.patch(w.base + '/api/vision/items/ask', { headers: AUTH, data });
    expect(answer.status(), await answer.text()).toBe(200);
  }
  expect(stored(w, 'ask').status).toBe('complete');
  expect(stored(w, 'ask').description).toEqual(OLD);
  const fixed = await request.patch(w.base + '/api/vision/items/old', { headers: AUTH, data: { description: 'Now words', was: { description: echo } } });
  expect(fixed.status(), await fixed.text()).toBe(200);
  expect(stored(w, 'old').description).toBe('Now words');
}));
