// V2.1 capture truth: a refused retry keeps both drafts, and leaving for another project asks about hidden drafts.
//   ../packaged playwright test e2e/v21-capture-truth.spec.js --workers=1 --output=../tmp/results
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PHONE, EVIDENCE, world, pairPhone, reloadAnyway } from '../test/helpers/v21-phone-paths.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'runs on the built page');
test.use({ channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 }, actionTimeout: 12_000,
  serviceWorkers: 'block' });
const SHOTS = join(EVIDENCE, 'shots');
test.setTimeout(120_000);

const btn = (root, name) => root.getByRole('button', { name, exact: true });
const box = (page, name) => page.getByRole('textbox', { name, exact: true });
const shot = (page, name) => page.screenshot({ path: join(SHOTS, name + '.png') });
const record = (w, id) => { try { return JSON.parse(readFileSync(join(w.sb.ws, 'docs/product/fluid/records', id + '.json'), 'utf8')); } catch { return null; } };
const pathIs = path => r => new URL(r.url()).pathname === path;

async function within(page, body, seed, options = { phoneAccess: false }) {
  mkdirSync(SHOTS, { recursive: true });
  const w = await world('capture-truth', seed, options);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await body(w);
    expect(errors).toEqual([]);
  } finally { await w.stop(); }
}

// Two clusters of one name: the real server refuses that name and asks for a handle.
let handle;
async function twoClusters(sb) {
  const provider = await new LocalFluidProvider().init(sb.ws);
  for (let n = 0; n < 2; n++) handle = (await provider.createRecord({ kind: 'cluster', title: 'Exports' })).handle;
}

// Earlier words are sent offline; after a reload newer words are typed before the project is known; then Retry is refused.
async function refusedBehind(page, w) {
  const posts = [];
  page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/ideabox/ideas') posts.push(r.postDataJSON()); });
  await pairPhone(page, w);
  const first = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
  await page.goto(w.base + '/m/ideas');
  await first;
  const f = {
    open: page.getByTestId('open-capture'), title: page.getByTestId('capture-title'), why: page.getByTestId('capture-description'),
    tag: page.getByTestId('capture-tag-input'), tags: page.getByTestId('capture-tags'), cluster: page.getByTestId('capture-cluster'),
    send: page.getByTestId('capture-submit'), cancel: page.getByTestId('capture-cancel'), author: box(page, 'Author'), posts,
  };
  const details = async () => { if (!await f.author.isVisible()) await page.getByText('Source, author and open questions').click(); };
  const fill = async (title, why, tag, cluster, author) => {
    await f.title.fill(title);
    await f.why.fill(why);
    await f.tag.fill(tag);
    await f.tag.press('Enter');
    await f.cluster.fill(cluster);
    await details();
    await f.author.fill(author);
  };
  await f.open.click();
  await fill('Earlier words', 'Earlier reason', 'earlier', 'Exports', 'Mira');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await f.send.click();
  await expect(f.send).toHaveText('Retry save');
  await page.unroute('**/api/ideabox/ideas');
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox', async route => { await held; await route.continue(); });
  await reloadAnyway(page);
  await f.open.click();
  await fill('Newer words', 'Newer reason', 'newer', 'Imports', 'Noor');
  release();
  await expect(f.send).toHaveText('Retry save');
  const refused = page.waitForResponse(pathIs('/api/ideabox/ideas'));
  await f.send.click();
  const answer = await refused;
  expect(answer.status(), await answer.text()).toBe(400);
  await expect(page.getByTestId('capture-sheet').getByRole('alert')).toContainText('2 cluster');
  f.shows = async (title, why, tag, cluster, author) => {
    await expect(f.title).toHaveValue(title);
    await expect(f.why).toHaveValue(why);
    await expect(f.tags).toHaveText(new RegExp('^' + tag));
    await expect(f.cluster).toHaveValue(cluster);
    await details();
    await expect(f.author).toHaveValue(author);
  };
  f.earlier = () => f.shows('Earlier words', 'Earlier reason', 'earlier', 'Exports', 'Mira');
  f.newer = () => f.shows('Newer words', 'Newer reason', 'newer', 'Imports', 'Noor');
  return f;
}

test.describe('phone', () => {
test.use(PHONE);

test('M2a a refused retry is editable, and the newer draft returns after the corrected save', async ({ page }) => within(page, async w => {
  const f = await refusedBehind(page, w);
  await expect(page.getByTestId('capture-aside')).toBeInViewport();
  await shot(page, 'm2-refused');
  await f.earlier();
  await expect(f.title).toBeEnabled();
  // Refused again as it stands: both are still there.
  await f.send.click();
  await expect(page.getByTestId('capture-sheet').getByRole('alert')).toContainText('2 cluster');
  await f.earlier();
  // Corrected, but the answer is lost: the retry that succeeds brings the newer draft back.
  await f.cluster.fill(handle);
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await f.send.click();
  await expect(f.send).toHaveText('Retry save');
  await page.unroute('**/api/ideabox/ideas');
  expect(f.posts).toHaveLength(4); // offline, two refusals, one lost: the page sent nothing by itself
  await f.send.click();
  await expect.poll(() => record(w, 'IDEA-1')?.title).toBe('Earlier words');
  await expect(f.title).toHaveValue('Newer words');
  await f.newer();
  await shot(page, 'm2-newer-back');
  expect(record(w, 'IDEA-2')).toBeNull();
  expect(f.posts).toHaveLength(5);
}, twoClusters, { phoneAccess: true }));

test('M2b cancelling the refused draft restores the newer one', async ({ page }) => within(page, async w => {
  const f = await refusedBehind(page, w);
  await f.earlier();
  await f.cancel.click();
  await expect(f.title).toHaveValue('Newer words');
  await f.newer();
  await shot(page, 'm2-after-cancel');
  expect(record(w, 'IDEA-1')).toBeNull();
  expect(f.posts).toHaveLength(2);
}, twoClusters, { phoneAccess: true }));
});

test('M5 Show other asks before a hidden draft is lost, and not when there is none', async ({ page }) => within(page, async w => {
  const other = join(w.sb.work, 'test-second');
  mkdirSync(join(other, '.compose'), { recursive: true });
  writeFileSync(join(other, '.compose/compose.json'), JSON.stringify({ version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } }));
  {
    const warning = page.getByText('What is typed on this page and not saved yet is lost.');
    const rail = name => page.locator('.ov > aside:visible').getByRole('button', { name, exact: true });
    const read = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
    await page.goto(w.base + '/?view=ideabox');
    await read;
    await btn(page, 'New idea').click();
    await box(page, 'Idea title').fill('Words out of sight');
    await rail('Roadmap').click();
    await expect(box(page, 'Idea title')).toHaveCount(0);
    expect((await w.api('/api/project/switch', { method: 'POST', body: JSON.stringify({ path: other }) })).status).toBe(200);
    const notice = page.getByTestId('project-elsewhere');
    await expect(notice).toContainText('test-second', { timeout: 30_000 });
    await page.evaluate(() => { window.__sameDocument = true; });
    await btn(notice, 'Show test-second').click();
    await expect(warning).toBeVisible();
    await shot(page, 'm5-warned');
    await page.keyboard.press('Escape');
    await expect(warning).toHaveCount(0);
    expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
    // The draft is still there; discarding it leaves nothing to ask about.
    await page.goBack();
    if (!await box(page, 'Idea title').isVisible()) await btn(page, 'New idea').click();
    await expect(box(page, 'Idea title')).toHaveValue('Words out of sight');
    await btn(page.getByTestId('new-idea-form'), 'Cancel').click();
    await btn(notice, 'Show test-second').click();
    await expect.poll(() => page.evaluate(() => window.__sameDocument ?? null).catch(() => 'loading')).toBe(null);
    await expect(warning).toHaveCount(0);
  }
}));

// The desktop form has no field the server refuses from ordinary typing, so this one answer is supplied by the test.
test('M2c the desktop form says the newer draft is kept, and the page asks before it is left', async ({ page }) => within(page, async w => {
  await page.goto(w.base + '/?view=ideabox');
  // The browser asks only after the person has acted on the page, so each reload here follows a click.
  const nothingAsked = async () => {
    const asked = [];
    const answer = dialog => { asked.push(dialog.type()); dialog.accept(); };
    page.on('dialog', answer);
    await page.reload();
    page.off('dialog', answer);
    expect(asked).toEqual([]);
  };
  // Asks to leave, and the person stays: the same document is still there.
  const stays = async () => {
    await page.evaluate(() => { window.__sameDocument = true; });
    const asked = page.waitForEvent('dialog');
    await page.evaluate(() => { setTimeout(() => location.reload()); });
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  };
  await btn(page, 'New idea').click();
  await btn(page.getByTestId('new-idea-form'), 'Cancel').click();
  await nothingAsked();
  await btn(page, 'New idea').click();
  await box(page, 'Idea title').fill('Not sent yet');
  await stays();
  await expect(box(page, 'Idea title')).toHaveValue('Not sent yet');
  await box(page, 'Idea title').fill('Earlier words');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await expect(btn(page, 'Add idea')).toBeEnabled(); // nothing is sent before the page knows its project
  await box(page, 'Idea title').press('Enter');
  await expect(btn(page, 'Retry save')).toBeVisible();
  await page.unroute('**/api/ideabox/ideas');
  let release;
  const held = new Promise(done => { release = done; });
  await page.route('**/api/ideabox', async route => { await held; await route.continue(); });
  await reloadAnyway(page);
  await btn(page, 'New idea').click();
  await box(page, 'Idea title').fill('Newer words');
  release();
  await page.route('**/api/ideabox/ideas', route => route.fulfill({ status: 400, json: { error: 'Refused by the test.' } }));
  await btn(page, 'Retry save').click();
  await expect(box(page, 'Idea title')).toHaveValue('Earlier words');
  await expect(page.getByTestId('capture-aside')).toBeInViewport();
  await expect(page.getByTestId('capture-aside')).toHaveText('Your newer draft is kept on this page. It returns once this one is saved or dropped.');
  await shot(page, 'm2-desktop-refused');
  await stays();
  await expect(box(page, 'Idea title')).toHaveValue('Earlier words');
  await btn(page.getByTestId('new-idea-form'), 'Cancel').click();
  await expect(box(page, 'Idea title')).toHaveValue('Newer words');
  await stays(); // the newer draft alone is still unsaved
  await btn(page.getByTestId('new-idea-form'), 'Cancel').click();
  await nothingAsked();
}));
