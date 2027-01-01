// Browser checks of actual file ownership, including a late reply from the real server.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import YAML from 'yaml';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { seedBuilder, SEED_NAME, SEED_STEP } from './flow-setup.mjs';

async function inEditor(page, check) {
  const sandbox = makeSandbox('workflow-replace');
  const read = name => readFileSync(join(sandbox.ws, 'pipelines', name + '.stratum.yaml'), 'utf8');
  const errors = [], writes = [];
  let flow;
  try {
    seedBuilder(sandbox);
    const before = read(SEED_NAME);
    flow = await editableFlow(sandbox);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== new URL(flow.base).origin && !['data:', 'blob:'].includes(url.protocol)) return route.abort();
      if (url.pathname.startsWith('/api/stratum-ui/specs/') && req.method() === 'POST') {
        writes.push({ name: url.pathname.split('/').at(-1), ...req.postDataJSON() });
      }
      return route.continue();
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(flow.base + '/?view=stratum');
    await page.getByRole('tab', { name: 'New pipeline', exact: true }).click();
    await page.getByTestId('builder-open').selectOption(SEED_NAME);
    const status = page.getByTestId('builder-status');
    await expect(status).toContainText('Opened ' + SEED_NAME);
    await check({ read, before, writes, status, name: page.getByTestId('builder-save-name'), save: page.getByTestId('builder-save') });
    expect(errors).toEqual([]);
  } finally {
    flow?.stop();
    sandbox.remove();
  }
}

async function edit(page, id) {
  await page.locator('[data-step-id="' + SEED_STEP + '"]').first().click();
  await page.getByLabel('field id').fill(id);
}

async function paste(page, text) {
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('import text').fill(text);
  await dialog.getByRole('button', { name: 'Import', exact: true }).press('Enter');
  return dialog;
}

test('New, another edit and Import leave the original alone until its draft is restored and saved', async ({ page }) => {
  await inEditor(page, async ({ before, read, name, status, save, writes }) => {
    await edit(page, 'unsaved');
    await page.getByRole('button', { name: 'New', exact: true }).press('Enter');
    await expect(name).toHaveValue('');
    await expect(save).toBeDisabled();
    await expect(page.getByTestId('builder-source')).toHaveCount(0);
    await expect(page.getByTestId('builder-aside')).toContainText(SEED_NAME);
    await page.getByRole('button', { name: 'add set step' }).click();
    await page.getByLabel('field id').fill('next-draft');
    const bad = await paste(page, 'version: 1\nflows: {}');
    await expect(bad).toContainText('does not name a flow');
    await bad.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('[data-step-id="next-draft"]').first()).toBeVisible();
    await expect(await paste(page, before.replaceAll(SEED_STEP, 'imported'))).toHaveCount(0);
    await expect(name).toHaveValue('');
    await expect(save).toBeDisabled();
    await expect(page.getByTestId('builder-source')).toHaveCount(0);
    expect(writes).toHaveLength(0);
    await name.fill(SEED_NAME);
    await save.click();
    await expect(status).toContainText('This pipeline changed');
    expect(writes[0]).toMatchObject({ name: SEED_NAME, expectedVersion: null });
    expect(read(SEED_NAME)).toBe(before);
    await name.fill('separate');
    await save.click();
    await expect(status).toContainText('Saved separate');
    expect(writes[1]).toMatchObject({ name: 'separate', expectedVersion: null });
    expect(YAML.parse(read('separate')).flows.main.steps[0].id).toBe('imported');
    expect(read(SEED_NAME)).toBe(before);
    const drafts = page.getByTestId('builder-aside');
    await drafts.selectOption('0');
    await expect(name).toHaveValue(SEED_NAME);
    await expect(page.locator('[data-step-id="unsaved"]').first()).toBeVisible();
    await save.click();
    await expect(status).toContainText('Updated ' + SEED_NAME);
    expect(writes[2].expectedVersion).toEqual(expect.any(String));
    expect(YAML.parse(read(SEED_NAME)).flows.main.steps[0].id).toBe('unsaved');
    await drafts.click();
    await expect(page.locator('[data-step-id="next-draft"]').first()).toBeVisible();
    await expect(save).toBeDisabled();
  });
});

test('a save that finishes late never reattaches the old file', async ({ page }) => {
  await inEditor(page, async ({ name, read, save, status }) => {
    let release, requested;
    const wait = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { requested = resolve; });
    await page.route('**/api/stratum-ui/specs/' + SEED_NAME, async route => {
      // Pause the browser request itself. Replaying it outside the browser
      // would not use the original page's local access.
      requested(route.request().method());
      await wait;
      await route.continue();
    }, { times: 1 });
    try {
      await edit(page, 'saved-step');
      await save.click();
      expect(await started).toBe('POST');
      await page.getByRole('button', { name: 'New', exact: true }).click();
      await expect(name).toHaveValue('');
      const response = page.waitForResponse(r => r.url().endsWith('/specs/' + SEED_NAME));
      release();
      const saved = await response;
      expect(saved.status()).toBe(200);
      await saved.finished();
      await expect(status).toContainText('New workflow');
      await expect(name).toHaveValue('');
      await expect(page.getByTestId('builder-source')).toHaveCount(0);
      await expect(save).toBeDisabled();
      expect(YAML.parse(read(SEED_NAME)).flows.main.steps[0].id).toBe('saved-step');
      const back = page.getByTestId('builder-aside');
      await expect(back).toHaveText('Bring back saved copy of ' + SEED_NAME);
      await back.click();
      await save.click();
      await expect(status).toContainText('Updated ' + SEED_NAME);
    } finally { release(); }
  });
});

test('a name typed during a slow save survives its reply and saves to its own file', async ({ page }) => {
  await inEditor(page, async ({ name, read, save, writes }) => {
    let release, requested;
    const wait = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { requested = resolve; });
    await page.route('**/api/stratum-ui/specs/' + SEED_NAME, async route => {
      writes.push({ name: SEED_NAME, ...route.request().postDataJSON() });
      requested();
      await wait;
      await route.continue();
    }, { times: 1 });
    try {
      await edit(page, 'saved-step');
      await save.click();
      await started;
      await page.getByRole('tab', { name: 'Runs', exact: true }).click();
      await page.getByRole('tab', { name: 'New pipeline', exact: true }).click();
      await name.fill('renamed');
      await page.getByRole('button', { name: 'New', exact: true }).click();
      const response = page.waitForResponse(r => r.url().endsWith('/specs/' + SEED_NAME));
      release();
      const saved = await response;
      expect(saved.status()).toBe(200);
      await saved.finished();
      const back = page.getByTestId('builder-aside');
      await expect(back).toHaveText('Bring back my unsaved edit of renamed');
      await back.click();
      await expect(name).toHaveValue('renamed');
      await expect(page.getByTestId('builder-source')).toContainText(SEED_NAME);
      await expect(page.locator('[data-step-id="saved-step"]').first()).toBeVisible();
      const first = read(SEED_NAME);
      await save.click();
      await expect(page.getByTestId('builder-status')).toContainText('Saved renamed');
      expect(writes.at(-1)).toMatchObject({ name: 'renamed', expectedVersion: null });
      expect(YAML.parse(read('renamed')).flows.main.steps[0].id).toBe('saved-step');
      expect(read(SEED_NAME)).toBe(first);
    } finally { release(); }
  });
});

test('translated New detaches the source and keeps the last edit', async ({ page }) => {
  await inEditor(page, async ({ name, read, before, save }) => {
    await edit(page, 'precious');
    const create = page.getByRole('button', {name: 'New', exact: true});
    await create.evaluate(button => {
      const translated = document.createElement('font');
      translated.textContent = 'Nuevo';
      button.replaceChildren(translated);
    });
    await page.getByText('Nuevo',{exact:true}).click();
    await expect(name).toHaveValue('');
    await expect(save).toBeDisabled();
    await page.getByTestId('builder-aside').click();
    await expect(page.locator('[data-step-id="precious"]').first()).toBeVisible();
    expect(read(SEED_NAME)).toBe(before);
  });
});

test('an unfinished field survives an activation without blur and a return from Runs', async ({page}) => {
  await inEditor(page, async ({ name, read, before, save, writes }) => {
    await page.locator('[data-step-id="' + SEED_STEP + '"]').first().click();
    const field = page.getByLabel('field set');
    const raw = '{"text": "still typing';
    for (const action of ['New','Import']) {
      await field.fill(raw);
      await page.getByRole('button', {name: action, exact: true}).evaluate(button => button.click());
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(name).toHaveValue(SEED_NAME);
      await expect(field).toHaveValue(raw);
    }
    await page.getByRole('tab', {name:'Runs', exact:true}).click();
    await page.getByRole('tab', {name:'New pipeline', exact:true}).click();
    await expect(field).toHaveValue(raw);
    await save.click();
    await expect(page.getByTestId('builder-status')).toContainText('invalid JSON');
    expect(writes).toEqual([]);
    expect(read(SEED_NAME)).toBe(before);
  });
});

// A reload keeps nothing the pane holds, so the browser must ask while a typed name is not saved.
test('a reload asks while an opened workflow carries an unsaved new name', async ({ page }) => {
  await inEditor(page, async ({ read, before, name, save, status }) => {
    const asked = [];
    page.on('dialog', async dialog => { asked.push(dialog.type()); await dialog.dismiss(); });
    const reloadAsks = async () => {
      const count = asked.length;
      const loaded = page.waitForEvent('load', { timeout: 5_000 }).then(() => true, () => false);
      await page.evaluate(() => { window.location.reload(); });
      await expect.poll(async () => asked.length > count || await loaded).toBe(true);
      return asked.length > count;
    };
    // Typing is a user gesture, which Chrome needs before it shows the question.
    await name.fill('renamed-flow');
    expect(await reloadAsks()).toBe(true);
    expect(asked).toEqual(['beforeunload']);
    await expect(name).toHaveValue('renamed-flow');
    await page.screenshot({ path: join(process.env.SM_SCRATCH_ROOT || test.info().outputDir, 'renamed-kept.png') });
    // The same name off screen: leaving the pane must not drop the question.
    await page.getByRole('tab', { name: 'Runs', exact: true }).click();
    await expect(name).toHaveCount(0);
    expect(await reloadAsks()).toBe(true);
    await page.getByRole('tab', { name: 'New pipeline', exact: true }).click();
    await expect(name).toHaveValue('renamed-flow');
    // Saved under the new name, nothing is left to lose.
    await save.click();
    await expect(status).toContainText('Saved renamed-flow');
    expect(read(SEED_NAME)).toBe(before);
    expect(await reloadAsks()).toBe(false);
  });
});

test('a reload does not ask for an opened workflow whose name was put back', async ({ page }) => {
  await inEditor(page, async ({ name }) => {
    const asked = [];
    page.on('dialog', async dialog => { asked.push(dialog.type()); await dialog.dismiss(); });
    await name.fill('renamed-flow');
    await name.fill(SEED_NAME);
    await page.reload({ waitUntil: 'load' });
    expect(asked).toEqual([]);
  });
});
