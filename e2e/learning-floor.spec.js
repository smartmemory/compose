// The "Too few to compare" caution in the preview and in the saved baseline, over a genuine lesson history.
import { test, expect } from '@playwright/test';
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { reviewStore } from '../test/helpers/lesson-review.js';
import { editableFlow } from './editable-flow.mjs';

const words = 'Too few to compare. Each side needs at least 5 runs with a known result.';

async function enter(page, base) {
  await page.goto(base + '/?view=first');
  await page.getByRole('navigation', { name: 'Lifecycle' }).getByRole('button', { name: 'Learning loop', exact: true }).click();
  const area = page.getByRole('region', { name: 'Lesson history' });
  await area.getByRole('button', { name: 'Load lesson history' }).click();
  await expect(area.getByRole('button', { name: 'Save a baseline' })).toBeVisible({ timeout: 20000 });
  return area;
}

async function look(page, dialog, name) {
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 820 });
    await expect(dialog.getByText(words)).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.LEARNING_SHOTS) await page.screenshot({ path: join(process.env.LEARNING_SHOTS, name + '-' + width + '.png'), animations: 'disabled' });
  }
}

test('a comparison below the floor says so before and after it is saved', async ({ page }) => {
  const sandbox = makeSandbox('test-learning-floor');
  const before = { ...process.env };
  let store, flow;
  try {
    store = reviewStore();
    Object.assign(process.env, store.env);
    cpSync(join(sandbox.ws, '.compose'), join(store.root, '.compose'), { recursive: true });
    flow = await editableFlow({ ...sandbox, ws: store.root });
    await (await enter(page, flow.base)).getByRole('button', { name: 'Save a baseline' }).click();
    const preview = page.getByRole('dialog', { name: 'Save a baseline', exact: true });
    await look(page, preview, 'preview');
    await expect(preview.getByRole('button', { name: 'Save comparison' })).toBeInViewport();
    await preview.getByRole('button', { name: 'Save comparison' }).click();
    await expect(preview).toBeHidden({ timeout: 15000 });
    await page.setViewportSize({ width: 1280, height: 820 });
    await (await enter(page, flow.base)).getByRole('button', { name: 'Saved baselines (1)' }).click();
    await look(page, page.getByRole('dialog', { name: 'Saved baselines', exact: true }), 'saved');
  } finally {
    flow?.stop();
    for (const key of Object.keys(store?.env ?? {})) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
    store?.remove();
    sandbox.remove();
  }
});
