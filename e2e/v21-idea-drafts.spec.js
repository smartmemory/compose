// V2.1 idea recovery: a recovered save and a newer draft stay apart, a late save touches only its own form,
// and unsent words wait for their own project.
//   ../packaged playwright test e2e/v21-idea-drafts.spec.js --workers=1 --output=../tmp/results
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { intakeWorld, SHOTS } from '../test/helpers/v21-intake-paths.js';
import { reloadAnyway } from '../test/helpers/v21-phone-paths.js';
import { observationProject } from '../test/helpers/observation-project.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'runs on the built page');
test.use({ channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 }, actionTimeout: 12_000,
  serviceWorkers: 'block' }); // the phone's worker would answer the read that is held here
test.setTimeout(120_000);

const btn = (root, name) => root.getByRole('button', { name, exact: true });
const box = (page, name) => page.getByRole('textbox', { name, exact: true });
const shot = (page, name) => page.screenshot({ path: join(SHOTS, name + '.png') });
const record = (w, id) => { try { return JSON.parse(w.text('docs/product/fluid/records/' + id + '.json')); } catch { return null; } };
const pathIs = path => r => new URL(r.url()).pathname === path;

async function within(page, body) {
  const w = await intakeWorld('test-intake');
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await body(w);
    expect(errors).toEqual([]);
  } finally { await w.stop(); }
}

async function openIdeas(page, w) {
  const first = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
  await page.goto(w.base + '/?view=ideabox');
  await first;
  await btn(page, 'New idea').click();
}

async function details(page) {
  if (!await box(page, 'Author').isVisible()) await page.getByText('Source, author and open questions').click();
}

// Draft A, by Mira, is sent and the reply never arrives. The page is reloaded with its first read held.
async function unconfirmedThenReload(page, w) {
  await openIdeas(page, w);
  await box(page, 'Idea title').fill('Earlier words');
  await box(page, 'Idea description').fill('Earlier reason');
  await details(page);
  await box(page, 'Author').fill('Mira');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await box(page, 'Idea title').press('Enter');
  await expect(btn(page, 'Retry save')).toBeVisible();
  await page.unroute('**/api/ideabox/ideas');
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox', async route => { await held; await route.continue(); });
  await reloadAnyway(page);
  await btn(page, 'New idea').click();
  return async () => {
    const read = page.waitForResponse(pathIs('/api/ideabox'));
    release();
    await read;
    await expect(btn(page, 'Retry save')).toBeVisible();
  };
}

test('H3a discarding the earlier save leaves the newer draft as it was typed', async ({ page }) => within(page, async w => {
  const answer = await unconfirmedThenReload(page, w);
  await box(page, 'Idea title').fill('Newer words');
  await answer();
  await shot(page, 'h3a-recovered');
  await btn(page, 'Discard local draft').click();
  await expect(box(page, 'Idea title')).toHaveValue('Newer words');
  await expect(box(page, 'Idea description')).toHaveValue('');
  await details(page);
  await shot(page, 'h3a-after-discard');
  await expect(box(page, 'Author')).toHaveValue('');
  await box(page, 'Idea title').press('Enter');
  await expect.poll(() => record(w, 'IDEA-1')?.title).toBe('Newer words');
  expect(JSON.stringify(record(w, 'IDEA-1'))).not.toContain('Mira');
}));

test('H3b an author entered for the newer draft stays after the earlier save succeeds', async ({ page }) => within(page, async w => {
  const answer = await unconfirmedThenReload(page, w);
  await box(page, 'Idea title').fill('Newer words');
  await details(page);
  await box(page, 'Author').fill('Mira');
  await answer();
  await btn(page, 'Retry save').click();
  await expect.poll(() => record(w, 'IDEA-1')?.title).toBe('Earlier words');
  await expect(box(page, 'Idea title')).toHaveValue('Newer words');
  await details(page);
  await shot(page, 'h3b-after-retry');
  await expect(box(page, 'Author')).toHaveValue('Mira');
}));

test('H3c a newer draft of only an author does not take the earlier title', async ({ page }) => within(page, async w => {
  const answer = await unconfirmedThenReload(page, w);
  await details(page);
  await box(page, 'Author').fill('Noor');
  await answer();
  await btn(page, 'Retry save').click();
  await expect.poll(() => record(w, 'IDEA-1')?.title).toBe('Earlier words');
  await expect(btn(page, 'Add idea')).toBeVisible(); // the save has finished and the details have settled
  await details(page);
  await shot(page, 'h3c-after-retry');
  await expect(box(page, 'Idea title')).toHaveValue('');
  await expect(box(page, 'Idea description')).toHaveValue('');
  await expect(box(page, 'Author')).toHaveValue('Noor');
}));

test('H3d the phone shows the tags and cluster that Retry will send', async ({ page }) => within(page, async w => {
  await page.setViewportSize({ width: 390, height: 844 });
  const first = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
  await page.goto(w.base + '/m/ideas');
  await first;
  await page.getByTestId('open-capture').click();
  const title = page.getByTestId('capture-title');
  const tag = page.getByTestId('capture-tag-input');
  const cluster = page.getByTestId('capture-cluster');
  await title.fill('Earlier words');
  await tag.fill('earlier');
  await tag.press('Enter');
  await cluster.fill('Exports');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await page.getByTestId('capture-submit').click();
  await expect(page.getByTestId('capture-submit')).toHaveText('Retry save');
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox', async route => { await held; await route.continue(); });
  await reloadAnyway(page);
  await page.getByTestId('open-capture').click();
  await title.fill('Newer words');
  await tag.fill('newer');
  await tag.press('Enter');
  await cluster.fill('Imports');
  release();
  await expect(page.getByTestId('capture-submit')).toHaveText('Retry save');
  await shot(page, 'h3d-phone-recovered');
  await expect(title).toHaveValue('Earlier words');
  await expect(page.getByTestId('capture-tags')).toContainText('earlier');
  await expect(page.getByTestId('capture-tags')).not.toContainText('newer');
  await expect(cluster).toHaveValue('Exports');
  await btn(page, 'Discard local draft').click();
  await expect(title).toHaveValue('Newer words');
  await expect(page.getByTestId('capture-tags')).toContainText('newer');
  await expect(page.getByTestId('capture-tags')).not.toContainText('earlier');
  await expect(cluster).toHaveValue('Imports');
}));

test('H4 a save that finishes late leaves the newer draft open', async ({ page }) => within(page, async w => {
  await openIdeas(page, w);
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox/ideas', async route => { await held; await route.continue(); });
  await box(page, 'Idea title').fill('Earlier words');
  await box(page, 'Idea title').press('Enter');
  await expect(btn(page, 'Saving…')).toBeVisible();
  await btn(page, 'Close').click();
  await btn(page, 'New idea').click();
  await btn(page, 'Discard local draft').click();
  await btn(page, 'New idea').click();
  await box(page, 'Idea title').fill('Newer words');
  const saved = page.waitForResponse(pathIs('/api/ideabox/ideas'));
  const read = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
  release();
  await saved;
  await read;
  await page.waitForTimeout(1000);
  await shot(page, 'h4-after-late-save');
  await expect(box(page, 'Idea title')).toHaveValue('Newer words');
}));

test('M6 unsent words wait for their own project', async ({ page }) => within(page, async w => {
  const other = observationProject('test-second', { version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } });
  try {
    const button = page.locator('[data-testid="project-btn"]:visible').first();
    const change = async root => {
      await button.click();
      const input = page.getByTestId('project-input');
      await input.fill(root);
      const read = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
      await input.press('Enter');
      await read;
      await expect(button).toHaveAttribute('title', root, { timeout: 20000 });
      if (!await box(page, 'Idea title').isVisible()) await btn(page, 'New idea').click();
      await details(page);
    };
    await openIdeas(page, w);
    await box(page, 'Idea title').fill('Words for the first');
    await box(page, 'Idea description').fill('First reason');
    await details(page);
    await box(page, 'Author').fill('Mira');
    await change(other.root);
    await expect(box(page, 'Idea title')).toHaveValue('');
    await expect(box(page, 'Author')).toHaveValue('');
    await box(page, 'Idea title').fill('Words for the second');
    await change(w.root);
    await shot(page, 'm6-back-in-first');
    await expect(box(page, 'Idea title')).toHaveValue('Words for the first');
    await expect(box(page, 'Idea description')).toHaveValue('First reason');
    await expect(box(page, 'Author')).toHaveValue('Mira');
    await change(other.root);
    await shot(page, 'm6-back-in-second');
    await expect(box(page, 'Idea title')).toHaveValue('Words for the second');
    await expect(box(page, 'Author')).toHaveValue('');
  } finally { other.remove(); }
}));