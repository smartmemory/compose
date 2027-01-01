// V2.1 034: words typed into a new idea survive the page's first read. The server's own reply is only held back.
//   ../packaged playwright test e2e/v21-early-edits.spec.js --workers=1 --output=../tmp/results
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { intakeWorld, SHOTS } from '../test/helpers/v21-intake-paths.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'runs on the built page');
test.use({ channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 }, actionTimeout: 12_000 });
test.setTimeout(120_000);

const btn = (root, name) => root.getByRole('button', { name, exact: true });
const shot = (page, name) => page.screenshot({ path: join(SHOTS, name + '.png') });
const record = (w, id) => JSON.parse(w.text('docs/product/fluid/records/' + id + '.json'));

async function within(page, seed, body) {
  const w = await intakeWorld('test-intake', seed);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await body(w);
    expect(errors).toEqual([]);
  } finally { await w.stop(); }
}

// Returns the release of the held first read; it resolves once the page has that reply.
async function holdFirstRead(page) {
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox', async route => { await held; await route.continue(); });
  return async () => {
    const read = page.waitForResponse(r => new URL(r.url()).pathname === '/api/ideabox');
    release();
    await read;
    await page.waitForTimeout(1000);
  };
}

async function typeDesktop(page, w) {
  const answer = await holdFirstRead(page);
  await page.goto(w.base + '/?view=ideabox');
  await btn(page, 'New idea').click();
  const title = page.getByRole('textbox', { name: 'Idea title' });
  const description = page.getByRole('textbox', { name: 'Idea description' });
  await title.fill('Include the order date');
  await description.fill('Planners retype it every week.');
  await page.getByText('Source, author and open questions').click();
  await page.getByRole('textbox', { name: 'Source' }).fill('docs/interviews/rd-4.md');
  return { answer, title, description };
}

async function expectKeptAndSaved(page, w, { title, description }) {
  await expect(title).toHaveValue('Include the order date');
  await expect(description).toHaveValue('Planners retype it every week.');
  await expect(page.getByRole('textbox', { name: 'Source' })).toHaveValue('docs/interviews/rd-4.md');
  await title.press('Enter');
  await expect.poll(() => { try { return record(w, 'IDEA-1'); } catch { return null; } })
    .toMatchObject({ title: 'Include the order date', source: 'docs/interviews/rd-4.md' });
}

test('034a words typed into New idea survive the first read', async ({ page }) => within(page, null, async w => {
  const form = await typeDesktop(page, w);
  // Enter before the answer neither clears the form nor sends an idea with no project.
  const posted = [];
  page.on('request', r => { if (r.method() === 'POST') posted.push(r.url()); });
  await form.title.press('Enter');
  await page.waitForTimeout(500);
  expect(posted).toEqual([]);
  await expect(form.title).toHaveValue('Include the order date');
  await form.answer();
  await shot(page, '034-desktop-after-read');
  await expectKeptAndSaved(page, w, form);
}));

const sourceOnly = project => project.put('docs/product/ideabox.md', '# Ideabox\n\n## Ideas\n\n### IDEA-7 — An idea not yet imported\n\n**Status:** NEW\n');

test('034b words survive a first read that brings the source review', async ({ page }) => within(page, sourceOnly, async w => {
  const form = await typeDesktop(page, w);
  await form.answer();
  await shot(page, '034-source-review-after-read');
  await expect(form.title).toHaveValue('Include the order date');
  await expect(form.description).toHaveValue('Planners retype it every week.');
}));

test('034c words typed into the phone capture sheet survive the first read', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await within(page, null, async w => {
    const answer = await holdFirstRead(page);
    await page.goto(w.base + '/m/ideas');
    await page.getByTestId('open-capture').click();
    const title = page.getByTestId('capture-title');
    const description = page.getByTestId('capture-description');
    await title.fill('Include the order date');
    await description.fill('Planners retype it every week.');
    await answer();
    await shot(page, '034-phone-after-read');
    await expect(title).toHaveValue('Include the order date');
    await expect(description).toHaveValue('Planners retype it every week.');
    // This browser is not paired, so the server refuses the write; what Capture sends is what is checked.
    const sent = page.waitForRequest(r => r.method() === 'POST' && new URL(r.url()).pathname === '/api/ideabox/ideas');
    await page.getByTestId('capture-submit').click();
    expect((await sent).postDataJSON()).toMatchObject({
      title: 'Include the order date', description: 'Planners retype it every week.', workspace: 'test-intake' });
  });
});

const docs = project => project.put('docs/features/RD-4/design.md', '# Export design\n\nOne row for each open order.\n');

test('050a a document link used before the Wiki check answers opens over the list', async ({ page }) => within(page, docs, async w => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route('**/api/wiki/available', async route => { await held; await route.continue(); });
  await page.goto(w.base + '/?view=tree');
  await page.getByText('Export the open rows').first().click();
  const opener = btn(page, 'design.md');
  await opener.click();
  const reader = page.getByTestId('document-reader');
  await expect(reader).toContainText('One row for each open order.');
  await expect(page).toHaveURL(/view=tree/);
  await shot(page, '050-early-before-answer');
  const answered = page.waitForResponse('**/api/wiki/available');
  release();
  await answered;
  await page.waitForTimeout(1000);
  await shot(page, '050-early-after-answer');
  await expect(reader).toContainText('One row for each open order.');
  await expect(page).toHaveURL(/view=tree/);
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);
  await expect(opener).toBeFocused();
}));

// A save left unconfirmed by an earlier load of this tab is still offered, and newer words are not lost to it.
test('034d an unconfirmed earlier save and newer words are both kept', async ({ page }) => within(page, null, async w => {
  const first = page.waitForResponse(r => new URL(r.url()).pathname === '/api/ideabox' && r.ok());
  await page.goto(w.base + '/?view=ideabox');
  await first;
  await btn(page, 'New idea').click();
  await page.getByRole('textbox', { name: 'Idea title' }).fill('Earlier words');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await page.getByRole('textbox', { name: 'Idea title' }).press('Enter');
  await expect(btn(page, 'Retry save')).toBeVisible();
  await page.unroute('**/api/ideabox/ideas');

  const answer = await holdFirstRead(page);
  await page.reload();
  await btn(page, 'New idea').click();
  const title = page.getByRole('textbox', { name: 'Idea title' });
  await title.fill('Newer words');
  await answer();
  await expect(title).toHaveValue('Earlier words');
  await btn(page, 'Retry save').click();
  await expect.poll(() => { try { return record(w, 'IDEA-1').title; } catch { return null; } }).toBe('Earlier words');
  await expect(title).toHaveValue('Newer words');
  await shot(page, '034-earlier-and-newer');
}));
