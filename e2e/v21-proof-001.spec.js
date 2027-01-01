// Flow 001, read the situation: Overview, then a count or the work in focus, then the effort behind it.
// A person sees what waits on them, what is held and what runs, and each number opens the records it counted.
import { test, expect } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { saved, seedWork, shot, watchWrites } from './v21-proof.mjs';

test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');

async function overview(page, body) {
  const sb = makeSandbox('test-v21-proof-001');
  const work = seedWork(sb);
  let app;
  try {
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/?view=first');
    const ui = {
      needs: page.getByRole('button', { name: /Needs you 2/ }),
      held: page.getByRole('button', { name: /1 held step/ }),
      focus: page.getByRole('button', { name: /^Test wave 2 steps · 1 held · 1 waiting/ }),
      drawer: page.getByRole('dialog'), main: page.locator('main').last(),
    };
    await expect(ui.focus).toBeVisible({ timeout: 30000 });
    await body({ sb, work, ...ui });
  } finally { await app?.stop(); work.restore(); sb.remove(); }
}

test('each count and the work in focus open the records they counted, after a reload too, and nothing is written', async ({ page }) => {
  const writes = watchWrites(page);
  await overview(page, async ({ sb, needs, held, focus, drawer, main }) => {
    const before = saved(sb.ws);
    await shot(page, '1-overview');
    await needs.click();
    for (const text of ['Which cutoff date?', 'Which format should we ship?', 'TEST-EXPORT-1']) await expect(main).toContainText(text);
    await shot(page, '2-needs-you');
    await page.reload();
    await expect(main).toContainText('Which cutoff date?', { timeout: 30000 });
    await page.goBack();

    await held.click();
    for (const text of ['Export account balances', 'Attempt 2', 'the step failed in the Stratum run', 'Review the export', 'test-run']) await expect(drawer).toContainText(text);
    await shot(page, '3-held-step');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);
    await expect(held).toBeFocused();

    await focus.focus();
    await page.keyboard.press('Enter');
    for (const text of ['Test wave', 'All steps (2)', 'Held (1)', 'Review the export: waits on Export account balances']) await expect(drawer).toContainText(text);
    await shot(page, '4-effort');
    await drawer.getByRole('button', { name: /^Held Export account balances/ }).click();
    await expect(drawer).toContainText('Attempt 2');
    await page.keyboard.press('Escape');

    await page.goto(new URL('/?view=first', page.url()).href);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(focus).toBeVisible({ timeout: 30000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, '5-narrow');
    expect(saved(sb.ws)).toEqual(before);
    expect(writes).toEqual([]);
  });
});

test('the counts follow the saved record: an answered question leaves, a finished step is no longer held', async ({ page }) => {
  await overview(page, async ({ work, held, drawer }) => {
    appendFileSync(work.queue, JSON.stringify({ id: 'test-date', unit: 'TEST-EXPORT-1', status: 'answered', by: 'owner', text: '31 December', ts: Math.floor(Date.now() / 1000) }) + '\n');
    writeFileSync(work.run, JSON.stringify({ id: 'test-run', steps: { export: { status: 'succeeded', attempts: [{ attempt: 3, at: new Date().toISOString() }] }, review: { status: 'pending' } } }));
    await page.reload();
    await expect(page.getByRole('button', { name: /Needs you 1/ })).toBeVisible({ timeout: 30000 });
    await expect(held).toHaveCount(0);
    await expect(page.getByText('0 held steps')).toBeVisible();
    const focus = page.getByRole('button', { name: /^Test wave 2 steps · 1 waiting/ });
    await expect(focus).toContainText('1 of 2 done');
    await shot(page, '6-followed');
    await focus.click();
    await expect(drawer).toContainText('All steps (2)');
    await expect(drawer).not.toContainText('Held (1)');
  });
});

const broken = (page, body) => overview(page, async ({ work, main }) => {
  writeFileSync(work.run, '{ broken');
  await page.reload();
  await expect(page.getByRole('button', { name: /^Test wave 2 steps/ })).toBeVisible({ timeout: 30000 });
  await body(main);
});

test('a run record that cannot be read is named, and its steps are unknown instead of waiting or done', async ({ page }) => {
  await broken(page, async main => {
    await expect(main).toContainText('Incomplete sources · stratum');
    await expect(page.getByRole('button', { name: /^Test wave 2 steps · 2 unknown/ })).toContainText('Progress unknown');
    await shot(page, '7-unreadable');
  });
});

// Whether a step is held also comes from its run, so a count of zero would be a guess here.
test('the held count is not given as zero while the run that holds the steps cannot be read', async ({ page }) => {
  await broken(page, async main => {
    await expect(main).toContainText('Incomplete sources · stratum');
    await expect(main).toContainText('Held steps unknown');
    await expect(main).toContainText('Held efforts unknown');
    await expect(main).not.toContainText(/0 held (steps|efforts)/);
  });
});
