// A genuine lesson history and a disposable editable session. The workspace never contacts a model.
import { test, expect } from '@playwright/test';
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { reviewStore } from '../test/helpers/lesson-review.js';
import { editableFlow } from './editable-flow.mjs';

async function enter(page,base) {
  await page.goto(base + '/?view=first');
  await page.getByRole('navigation',{name:'Lifecycle'}).getByRole('button',{name:'Learning loop', exact:true}).click();
  const area = page.getByRole('region',{name:'Lesson history'});
  await area.getByRole('button',{name:'Load lesson history'}).click();
  await expect(area.getByRole('button',{name:'Save a baseline'})).toBeVisible({ timeout:20000 });
  return area;
}

test('exclude one result, save it once, reload, inspect the original run and return', async ({page}) => {
  const sandbox = makeSandbox('test-learning-baseline');
  let store, flow;
  const before = {...process.env}, errors = [], writes = [];
  page.on('pageerror',e => errors.push(e.message));
  page.on('request',r => {
    const path = new URL(r.url()).pathname;
    if (r.method() === 'POST' && path !== '/api/desktop/access') writes.push(path);
  });
  try {
    store = reviewStore();
    Object.assign(process.env,store.env);
    cpSync(join(sandbox.ws,'.compose'),join(store.root,'.compose'),{recursive:true});
    flow = await editableFlow({...sandbox,ws:store.root});
    const lifecycle = join(store.root,'.stratum/learn/lifecycle.jsonl');
    const original = readFileSync(lifecycle);
    const area = await enter(page,flow.base);
    const origin = page.url();
    const save = area.getByRole('button',{name:'Save a baseline'});
    await save.press('Enter');
    const dialog = page.getByRole('dialog',{name:'Save a baseline',exact:true});
    // The newest text stands first. The failed run belongs to the first one.
    const choice = dialog.getByRole('combobox');
    await expect(choice.getByRole('option').first()).toHaveText(/Text 2$/);
    await expect(choice.locator('option:checked')).toHaveText(/Text 2$/);
    const first = await choice.getByRole('option',{name:/Text 1$/}).getAttribute('value');
    await choice.selectOption(first);
    await expect(dialog).toContainText('5 known of 5 results');
    const failure = dialog.getByRole('listitem').filter({hasText:store.ids.failed});
    await failure.getByRole('checkbox').check();
    await expect(dialog).toContainText('4 known of 5 results · 1 excluded · 0 unknown');
    const commit = dialog.getByRole('button',{name:'Save comparison'});
    await expect(commit).toBeDisabled();
    const note = 'Different environment during the outage.';
    await failure.getByRole('textbox').fill(note);
    for (const width of [1280,390,320]) {
      await page.setViewportSize({width,height:820});
      await expect(commit).toBeInViewport();
      await expect(dialog.getByText(/4 known of 5 results/)).toBeInViewport({ratio:1});
      expect(await dialog.evaluate(el => el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      if (process.env.LEARNING_SHOTS) await page.screenshot({path:join(process.env.LEARNING_SHOTS,'baseline-'+width+'.png')});
    }
    await commit.press('Enter');
    await expect(dialog).toBeHidden({timeout:15000});
    await expect(save).toBeFocused();
    await expect(area.getByText('Saved baselines (1)')).toBeVisible();
    await page.setViewportSize({width:1280,height:840});
    const after = await enter(page,flow.base);
    const saved = after.getByRole('button',{name:'Saved baselines (1)'});
    await saved.press('Enter');
    const history = page.getByRole('dialog',{name:'Saved baselines',exact:true});
    await expect(history).toContainText('4 known of 5 results · 1 excluded · 0 unknown');
    const row = history.getByRole('listitem').filter({hasText:store.ids.failed});
    await expect(row).toContainText(note);
    const inspect = row.getByRole('button',{name:/Inspect Stratum run/});
    await inspect.press('Enter');
    const run = page.getByRole('dialog',{name:'Stratum · plan'});
    await expect(run).toContainText(store.ids.failed);
    await expect(run).toContainText("received 'done'", {timeout:10000});
    await page.keyboard.press('Escape');
    await expect(inspect).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(saved).toBeFocused();
    await expect(page).toHaveURL(origin);
    expect(readFileSync(lifecycle)).toEqual(original);
    expect(writes).toEqual(['/api/process/lessons']);
    expect(errors).toEqual([]);
  } finally {
    flow?.stop();
    for (const key of Object.keys(store?.env ?? {})) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
    store?.remove();
    sandbox.remove();
  }
});
