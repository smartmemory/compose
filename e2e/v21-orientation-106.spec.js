// V2.1 approved repair 106: Reset to Defaults names the spending stop. Run through ../packaged. Every project here is throwaway.
import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, watch, shot, tabTo } from '../test/helpers/v21-orientation-paths.js';

const STOP_LINE = 'When a feature reaches its limit: Start no new step goes back to Warn and go on';

async function run(page, name, check) {
  const w = await world();
  const seen = watch(page);
  try {
    await check(w);
    expect(seen.errors).toEqual([]);
    expect(seen.outside).toEqual([]);
  } catch (error) {
    await shot(page, name + '-failed');
    throw error;
  } finally {
    await page.close();
    await w.cleanup();
  }
}

test('106 the reset question names the stop at the feature limit; cancel keeps it, confirm removes it', async ({ page }) => {
  await run(page, 'repair-106', async ({ base, first }) => {
    const file = join(first, '.compose/data/settings.json');
    const saved = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
    await page.goto(base + '/?view=settings');
    const reset = page.getByRole('button', { name: 'Reset to Defaults' });
    const ask = page.getByRole('dialog');
    const limit = page.getByRole('combobox', { name: /reaches its limit/i });
    // Where the shared confirm dialog leaves the focus is printed, not judged: the approval is about its words.
    const focused = () => page.evaluate(() => (document.activeElement === document.body ? 'BODY' : document.activeElement.textContent.trim().slice(0, 30)));
    const openQuestion = async () => {
      await tabTo(page, reset);
      await page.keyboard.press('Enter');
      await expect(ask).toBeVisible();
    };
    await expect(reset).toBeVisible({ timeout: 30000 });
    // With "Warn and go on" in effect there is no stop to lose.
    await openQuestion();
    await expect(ask).not.toContainText('reaches its limit');
    await page.keyboard.press('Escape');
    await limit.selectOption('stop');
    await tabTo(page, page.getByRole('button', { name: 'Put into effect' }));
    await page.keyboard.press('Enter');
    await expect.poll(() => saved().budget?.at_ceiling).toBe('stop');
    await expect(page.getByTestId('rules-changes')).toHaveCount(0);
    const before = saved();
    await openQuestion();
    await expect(ask).toContainText(STOP_LINE);
    await shot(page, 'repair-106-question');
    await tabTo(page, ask.getByRole('button', { name: 'Cancel' }), { limit: 8 });
    await page.keyboard.press('Enter');
    await expect(ask).toHaveCount(0);
    expect(saved()).toEqual(before);
    await expect(limit).toHaveValue('stop');
    console.log('FOCUS AFTER CANCEL ' + await focused());
    await shot(page, 'repair-106-cancelled');
    await openQuestion();
    await tabTo(page, ask.getByRole('button', { name: 'Confirm' }), { limit: 8 });
    await page.keyboard.press('Enter');
    await expect.poll(() => saved().budget).toBeUndefined();
    await expect(limit).toHaveValue('warn');
    console.log('FOCUS AFTER CONFIRM ' + await focused());
    await shot(page, 'repair-106-confirmed');
  });
});
