// Flow 097, launch from the header: Launch, then a fix, a new lifecycle or resume, its scope, the confirmation.
// The last press is made for real, with a stand-in agent: the build it starts is followed to its end, on the page and in the record.
import { test, expect } from '@playwright/test';
import { saved, shot, watchWrites } from './v21-proof.mjs';
import { pipeline, startWorld } from './v21-proof-agent.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
test.setTimeout(90000);

const PROJECT = {
  'pipelines/bug-fix.stratum.yaml': pipeline('bug_fix', ['task']),
  'pipelines/new.stratum.yaml': pipeline('new', ['intent', 'projectName']),
  'docs/bugs/BUG-EXPORT/description.md': '# BUG-EXPORT: balances export is empty\n\nThe file has a header only.\n',
};
const START = 'POST /api/build/start';

/** The project open on Flow, with the ways a person has to launch. */
async function launch(page, body) {
  const w = await startWorld('test-v21-proof-097', PROJECT);
  try {
    page.setDefaultTimeout(10000);
    const writes = watchWrites(page);
    const visit = async () => {
      await page.goto(w.base + '/?view=first&tab=work');
      await expect(page.getByRole('heading', { name: 'Flow' }).first()).toBeVisible({ timeout: 30000 });
    };
    const open = async () => {
      await page.getByTestId('header-overflow-trigger').click();
      await page.getByTestId('launch-popover-toggle').click();
    };
    const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('build-review-body') });
    const askFix = async () => {
      await open();
      await page.getByTestId('launch-bugcode-input').fill('BUG-EXPORT');
      await page.getByTestId('launch-description').fill('Export writes only the header row');
      await page.getByTestId('launch-submit').click();
      await expect(dialog).toContainText('Start BUG-EXPORT?');
    };
    /** A room after a fresh load, as its text. */
    const room = async view => {
      await page.goto(w.base + '/?view=' + view);
      await expect(page.getByText(/All clear|^● 1 interrupted build$/)).toBeVisible({ timeout: 30000 });
      return page.locator('main').last();
    };
    await visit();
    await body({ w, writes, visit, open, dialog, askFix, room });
  } finally { await w.stop(); }
}

test('a fix starts once, only after the confirmation, and is followed to its end', async ({ page }) => {
  await launch(page, async ({ w, writes, visit, dialog, askFix, room }) => {
    const before = saved(w.sb.ws);
    await askFix();
    await expect(dialog).toContainText('Export writes only the header row');
    await expect(dialog).not.toContainText('Reading what the build would use');
    await shot(page, '1-confirm-fix');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(saved(w.sb.ws)).toEqual(before);
    expect(w.agents()).toEqual([]);

    await page.reload();
    await askFix();
    await dialog.getByRole('button', { name: 'Confirm start' }).click();
    await expect.poll(() => w.agents().length, { timeout: 30000 }).toBe(1);
    expect(w.json('active-build.json')).toMatchObject({ featureCode: 'BUG-EXPORT', mode: 'bug', status: 'running', task: 'Export writes only the header row', currentStepId: 'work' });
    const run = w.json('active-build.json').flowId;
    await visit();
    await expect(page.locator('body')).toContainText('BUG-EXPORT · building', { ignoreCase: true, timeout: 20000 });
    await shot(page, '2-running-after-reload');

    w.finish();
    await expect.poll(() => w.lines('build-history.jsonl').map(b => [b.featureCode, b.flowId, b.status]), { timeout: 30000 }).toEqual([['BUG-EXPORT', run, 'complete']]);
    await expect(page.locator('body')).toContainText('BUG-EXPORT · finished', { ignoreCase: true, timeout: 20000 });
    const past = await room('build-history');
    await expect(past).toContainText('BUG-EXPORT', { timeout: 20000 });
    // Nothing checked the result, and the page says so instead of calling it done.
    await expect(past).toContainText('No test ran in this build.');
    await expect(past.getByText('needs review', { exact: true }).filter({ visible: true })).toBeVisible();
    await shot(page, '3-past-builds');
    expect(writes).toEqual([START]);
    expect(w.agents()).toHaveLength(1);
  });
});

test('a fix whose agent breaks is told as failed, with the reason, also after a reload', async ({ page }) => {
  await launch(page, async ({ w, dialog, askFix, room }) => {
    w.finish('fail');
    await askFix();
    await dialog.getByRole('button', { name: 'Confirm start' }).click();
    await expect.poll(() => w.lines('build-history.jsonl').map(b => [b.featureCode, b.status]), { timeout: 40000 }).toEqual([['BUG-EXPORT', 'failed']]);
    expect(w.lines('build-history.jsonl')[0].failureReason).toContain('The stand-in agent broke.');
    await expect(page.locator('body')).toContainText('The stand-in agent broke.');
    await shot(page, '4-failed');
    const past = await room('build-history');
    await expect(past).toContainText('BUG-EXPORT', { timeout: 20000 });
    await expect(past).toContainText('The stand-in agent broke.');
    await shot(page, '5-failed-past-builds');
  });
});

/** A running fix whose server and agent are gone without a word, and the server started again. Returns the run. */
async function cutOff({ w, dialog, askFix }) {
  await askFix();
  await dialog.getByRole('button', { name: 'Confirm start' }).click();
  await expect.poll(() => w.agents().length, { timeout: 30000 }).toBe(1);
  const run = w.json('active-build.json').flowId;
  await w.crash();
  await w.restart();
  return run;
}

test('a fix cut off by a crash goes on with the same run', async ({ page }) => {
  await launch(page, async world => {
    const { w, writes, visit, open, dialog, room } = world;
    const run = await cutOff(world);
    await expect((await room('dashboard')).getByTestId('home-interrupted-row')).toContainText('BUG-EXPORT', { timeout: 20000 });
    await shot(page, '6-after-crash');
    await visit();
    await open();
    await page.getByTestId('launch-mode-resume').click();
    await expect(page.getByTestId('launch-resume-target')).toContainText('BUG-EXPORT');
    await page.getByTestId('launch-submit').click();
    await expect(dialog).toContainText('Resume BUG-EXPORT?');
    await shot(page, '7-confirm-resume');
    expect(w.agents()).toHaveLength(1);
    w.finish();
    await dialog.getByRole('button', { name: 'Confirm resume' }).click();
    await expect.poll(() => w.lines('build-history.jsonl').map(b => [b.featureCode, b.flowId, b.status]), { timeout: 40000 }).toEqual([['BUG-EXPORT', run, 'complete']]);
    await expect(page.locator('body')).toContainText('BUG-EXPORT · complete');
    await shot(page, '8-resumed');
    expect(writes).toEqual([START, START]);
  });
});

// The headline counts questions and approvals. A cut-off fix is neither, and still waits for the person.
test('the home room does not say nothing needs you above a fix that waits to be resumed', async ({ page }) => {
  await launch(page, async world => {
    await cutOff(world);
    const home = await world.room('dashboard');
    await expect(home).toContainText('To go on, open Launch in the header and choose Resume.', { timeout: 20000 });
    await expect(home).not.toContainText('Nothing needs you', { timeout: 3000 });
    await expect(home.getByTestId('what-cut-off')).toHaveText('1 interrupted build waits for you');
    await shot(page, '12-cut-off-waits');
    const chip = page.getByTestId('notify-chip');
    await expect(chip).toContainText('1 interrupted build');
    await chip.click();
    await expect(page.getByTestId('notify-tray')).not.toContainText('Nothing open');
    await expect(page.getByTestId('notify-cut-off')).toBeVisible();
    await shot(page, '13-cut-off-tray');
  });
});

/** A new lifecycle from its intent to its end. */
async function makeNew(page, { w, open, dialog }) {
  await open();
  await page.getByTestId('launch-mode-new').click();
  await expect(page.getByTestId('launch-submit')).toBeDisabled();
  await page.getByTestId('launch-intent-input').fill('Let accountants export balances as CSV');
  await page.getByTestId('launch-submit').click();
  await expect(dialog).toContainText('Let accountants export balances as CSV');
  await shot(page, '9-confirm-new');
  expect(w.agents()).toEqual([]);
  await dialog.getByRole('button', { name: 'Confirm start' }).click();
  await expect.poll(() => w.agents().length, { timeout: 30000 }).toBe(1);
  expect(w.json('active-build.json')).toMatchObject({ mode: 'new', status: 'running' });
  w.finish();
  await expect.poll(() => w.json('active-build.json')?.status, { timeout: 30000 }).toBe('complete');
}

test('a new lifecycle starts once from its intent and says when it is done', async ({ page }) => {
  await launch(page, async world => {
    await makeNew(page, world);
    await expect(page.locator('body')).toContainText('new feature · completed', { timeout: 20000 });
    await shot(page, '10-new-done');
    expect(world.writes).toEqual([START]);
  });
});

// A finished new lifecycle has one line among the past builds. Without it the page said that none has ended.
test('a finished new lifecycle is among the past builds', async ({ page }) => {
  await launch(page, async world => {
    await makeNew(page, world);
    const past = await world.room('build-history');
    await expect(past.getByText('complete', { exact: true }).filter({ visible: true })).toHaveCount(1, { timeout: 20000 });
    await expect(past.getByRole('button', { name: 'ws', exact: true })).toBeVisible();
    await shot(page, '11-new-past-builds');
    await expect(past).not.toContainText('No past builds yet', { timeout: 3000 });
    expect(world.w.lines('build-history.jsonl')).toHaveLength(1);
  });
});
