// V2.1 idea association: an idea is linked only to its own question in its own project, and an unconfirmed
// save is offered only by the form it came from. Two made-up projects share one question identifier.
//   ../packaged playwright test e2e/v21-idea-association.spec.js --workers=1 --output=../tmp/results
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { intakeWorld, SHOTS } from '../test/helpers/v21-intake-paths.js';
import { observationProject } from '../test/helpers/observation-project.js';
import { addIdea, ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { parseQuestion, readQuestions, saveQuestion } from '../lib/research-question.js';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'runs on the built page');
test.use({ channel: 'chrome', headless: true, viewport: { width: 1280, height: 900 }, actionTimeout: 12_000,
  serviceWorkers: 'block' });
test.setTimeout(120_000);

const FIRST = '00000000-0000-4000-8000-000000000001';
const SECOND = '00000000-0000-4000-8000-000000000002';
const Q1 = 'discussion:' + FIRST;
const Q2 = 'discussion:' + SECOND;

const btn = (root, name) => root.getByRole('button', { name, exact: true });
const title = page => page.getByRole('textbox', { name: 'Idea title', exact: true });
const shot = (page, name) => page.screenshot({ path: join(SHOTS, name + '.png') });
const pathIs = path => r => new URL(r.url()).pathname === path;
const ask = (root, mark, text) => saveQuestion(root, parseQuestion({ action: 'ask', mark, text }), 'Mira');
const linked = (root, id) => readQuestions(root).find(row => row.id === id).ideas;
const ideas = async root => (await (await ideaboxContext(root, { config: {}, origin: 'ui:ideabox' })).provider
  .listRecords({ kind: 'idea' })).map(idea => idea.title);

async function within(page, body) {
  const w = await intakeWorld('test-intake', project => {
    ask(project.root, FIRST, 'Which file do planners need?');
    ask(project.root, SECOND, 'Who reads the export?');
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await body(w);
    expect(errors).toEqual([]);
  } finally { await w.stop(); }
}

const openQuestion = async (page, w, id) => {
  await page.goto(w.base + '/?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: 'test-intake', question: id }));
  await btn(page, '＋ Capture idea').click();
};

const openMain = async (page, w) => {
  const first = page.waitForResponse(r => pathIs('/api/ideabox')(r) && r.ok());
  await page.goto(w.base + '/?view=ideabox');
  await first;
  await btn(page, 'New idea').click();
};

// The words are sent and the request never reaches the server: an unconfirmed save.
async function sendUnanswered(page, words) {
  await title(page).fill(words);
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await title(page).press('Enter');
  await expect(btn(page, 'Retry save')).toBeVisible();
  await page.unroute('**/api/ideabox/ideas');
}

test('a late answer links nothing in the project opened meanwhile', async ({ page }) => within(page, async w => {
  const other = observationProject('test-second', { version: 2, capabilities: { stratum: false, lifecycle: false, guard: false } });
  try {
    ask(other.root, FIRST, 'Which file do planners need?');
    await addIdea(await ideaboxContext(other.root, { config: {}, origin: 'ui:ideabox' }), { title: 'Idea of the second' });
    const button = page.locator('[data-testid="project-btn"]:visible').first();
    const change = async root => {
      await button.click();
      const input = page.getByTestId('project-input');
      await input.fill(root);
      await input.press('Enter');
      await expect(button).toHaveAttribute('title', root, { timeout: 20000 });
    };
    await openQuestion(page, w, Q1);
    await title(page).fill('Idea of the first');
    // The save is answered, but the list read that follows it is still on its way when the project changes.
    let release, sent = false, waitingRead;
    const held = new Promise(done => { release = done; });
    const reading = new Promise(done => { waitingRead = done; });
    await page.route('**/api/ideabox', async route => {
      if (sent && route.request().headers()['x-compose-workspace-id'] === 'test-intake') { waitingRead(); await held; }
      await route.continue();
    });
    page.on('request', r => { if (r.method() === 'POST' && pathIs('/api/ideabox/ideas')(r)) sent = true; });
    await title(page).press('Enter');
    await reading;
    await change(other.root);
    release();
    await page.waitForTimeout(2000);
    await shot(page, 'association-late-in-second');
    expect(linked(other.root, Q1)).toEqual([]);
    expect(linked(w.root, Q1)).toEqual([]);
    expect(await ideas(w.root)).toEqual(['Idea of the first']);

    // Back in its own project the same save is offered again and links once, to the same question.
    await change(w.root);
    await openQuestion(page, w, Q1);
    await expect(title(page)).toHaveValue('Idea of the first');
    await shot(page, 'association-late-retry');
    await btn(page, 'Retry save').click();
    await expect.poll(() => linked(w.root, Q1)).toEqual(['IDEA-1']);
    expect(await ideas(w.root)).toEqual(['Idea of the first']);
    expect(linked(other.root, Q1)).toEqual([]);
  } finally { other.remove(); }
}));

test('an unconfirmed save is offered only by the form it came from', async ({ page }) => within(page, async w => {
  await openMain(page, w);
  await sendUnanswered(page, 'Main words');

  await openQuestion(page, w, Q1);
  await shot(page, 'association-question-after-main');
  const retry = btn(page, 'Retry save');
  await expect.soft(retry).toHaveCount(0);
  if (await retry.count()) { // only when the wrong form offers it: show where it would send the idea
    await retry.click();
    await page.waitForTimeout(2000);
  }
  expect(linked(w.root, Q1), 'the main idea is not linked to the question').toEqual([]);
  await sendUnanswered(page, 'Words of the first question');

  await openQuestion(page, w, Q2);
  await shot(page, 'association-second-question');
  await expect(btn(page, 'Retry save')).toHaveCount(0);
  await expect(title(page)).toHaveValue('');

  await openMain(page, w);
  await expect(title(page)).toHaveValue('Main words');

  await openQuestion(page, w, Q1);
  await expect(title(page)).toHaveValue('Words of the first question');
  await btn(page, 'Retry save').click();
  await expect.poll(() => linked(w.root, Q1)).toEqual(['IDEA-1']);
  expect(linked(w.root, Q2)).toEqual([]);

  await openMain(page, w);
  await expect(title(page)).toHaveValue('Main words');
  await btn(page, 'Retry save').click();
  await expect.poll(() => ideas(w.root)).toEqual(expect.arrayContaining(['Main words', 'Words of the first question']));
  expect(linked(w.root, Q1)).toEqual(['IDEA-1']);
  expect(linked(w.root, Q2)).toEqual([]);
}));

test('one open capture cannot erase the other form’s unconfirmed save', async ({ page }) => within(page, async w => {
  // The full idea toolbar is present once there is at least one idea.
  await addIdea(await ideaboxContext(w.root, { config: {}, origin: 'ui:ideabox' }), { title: 'Starting point' });
  await openQuestion(page, w, Q1);
  const question = page.getByTestId('new-idea-form');
  await title(question).fill('Held by question');
  await btn(page, 'New idea').click();
  const both = page.getByTestId('new-idea-form');
  await expect(both).toHaveCount(2);
  const main = both.first();
  await title(main).fill('Independently saved');
  await page.route('**/api/ideabox/ideas', route => route.abort());
  await title(both.last()).press('Enter');
  await expect(btn(both.last(), 'Retry save')).toBeVisible();
  await page.unroute('**/api/ideabox/ideas');
  await btn(both.last(), 'Close').click();
  await btn(main, 'Add idea').click();
  await expect.poll(() => ideas(w.root)).toContain('Independently saved');
  await openQuestion(page, w, Q1);
  await expect(title(page)).toHaveValue('Held by question');
  await btn(page, 'Retry save').click();
  await expect.poll(() => linked(w.root, Q1)).toHaveLength(1);
  expect((await ideas(w.root)).sort()).toEqual(['Held by question', 'Independently saved', 'Starting point']);
}));
