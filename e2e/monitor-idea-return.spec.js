// T05. Prove that a saved idea survives leaving Research and a fresh Compose
// process. Only the disposable local project is writable. No plan is created.
import { expect, test } from '@playwright/test';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { addIdea, ideaboxContext } from '../lib/fluid/ideabox-ops.js';

const idea = 'Warn me when a scheduled export is late';
const previous = 'Choose an earlier time for exports';
const button = (root, name) => root.getByRole('button', { name, exact: true });

async function visit(browser, base, width, history) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => history.errors.push(e.message));
  page.on('request', req => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path === '/api/ideabox/ideas') history.adds.push(req.postDataJSON().title);
    if (!['GET', 'OPTIONS', 'HEAD'].includes(req.method()) &&
      /^\/api\/(roadmap|work-control|build|research\/drafts|ideabox\/ideas\/)/.test(path)) history.changes.push(path);
  });
  try {
    await page.goto(base + '/?view=first');
    const tab = button(page.getByRole('navigation', { name: 'Lifecycle' }), 'Research & ideas');
    await expect(button(page, 'Monitor').first()).toBeVisible({ timeout: 30000 });
    if (!await tab.isVisible()) await button(page, 'Navigation').click();
    await tab.click();
    await expect(button(page, previous)).toBeVisible({ timeout: 15000 });
    return page;
  } catch (error) {
    await ctx.close();
    throw error;
  }
}

// One explicit submission. Leave the view before discarding the browser state.
async function save(page) {
  await button(page, 'New idea').click();
  const form = page.getByRole('form', { name: 'New idea' });
  await form.getByLabel('Idea title').fill(idea);
  const saved = page.waitForResponse(res => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/ideabox/ideas');
  await button(form, 'Add idea').press('Enter');
  const response = await saved;
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  expect(id).toBeTruthy();
  await expect(button(page, idea)).toBeVisible();
  await expect(button(page, 'New idea')).toBeFocused();
  await button(page, 'Monitor').first().click();
  await expect(page.getByTestId('first-screen')).toBeVisible();
  await expect(button(page, idea)).toHaveCount(0);
  return id;
}

async function find(page, id) {
  const search = page.getByLabel('Search ideas');
  await expect(search).toHaveValue('');
  await search.fill('SCHEDULED EXPORT');
  await expect(button(page, previous)).toHaveCount(0);
  const result = button(page, idea);
  await expect(result).toHaveCount(1);
  await result.press('Enter');
  const close = button(page, 'Close idea');
  await expect(close).toBeFocused();
  await expect.poll(() => new URL(page.url()).searchParams.get('idea')).toBe(id);
  const editor = page.getByRole('textbox', { name: 'Comment', exact: true });
  await editor.fill('Not posted');
  await editor.press('Escape');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Not posted');
  await editor.clear();
  await close.click();
  await expect(result).toBeFocused();
  await result.press('Enter');
  await expect(close).toBeFocused();
  await close.press('Escape');
  await expect(result).toBeFocused();
  await result.press('Enter');
  await expect(close).toBeFocused();
  await page.goBack();
  await expect(result).toBeFocused();
  await page.goForward();
  await expect(close).toBeFocused();
  await close.click();
  await expect(result).toBeFocused();
  await expect(search).toHaveValue('SCHEDULED EXPORT');
  await search.fill(id);
  await expect(result).toHaveCount(1);
  await expect(button(page, previous)).toHaveCount(0);
}

for (const width of [1280, 390, 320]) {
  test('save an idea from Monitor, leave and find it in a fresh session at ' + width, async ({ browser }) => {
    const sb = makeSandbox('test-monitor-idea-return');
    const history = { errors: [], adds: [], changes: [] };
    let server, dev, page;
    try {
      await addIdea(await ideaboxContext(sb.ws), { title: previous });
      if (process.env.COMPOSE_PACKAGED_UI === '1') server = await startServer(sb);
      else dev = await editableFlow(sb);
      page = await visit(browser, (server ?? dev).base, width, history);
      const id = await save(page);
      await page.context().close();
      page = null;
      if (server) {
        const exited = once(server.child, 'exit');
        stopAll(server.child);
        await exited;
        server = await server.restart();
      } else {
        dev.stop();
        dev = await editableFlow(sb);
      }
      page = await visit(browser, (server ?? dev).base, width, history);
      await find(page, id);
      const { provider } = await ideaboxContext(sb.ws);
      const ideas = await provider.listRecords({ kind: 'idea' });
      expect(ideas).toHaveLength(2);
      expect(ideas.filter(row => row.handle === id && row.title === idea)).toHaveLength(1);
      expect(existsSync(join(sb.ws, 'ROADMAP.md'))).toBe(false);
      expect(history).toEqual({ errors: [], adds: [idea], changes: [] });
    } finally {
      await page?.context().close();
      dev?.stop();
      stopAll(server?.child);
      sb.remove();
    }
  });
}
