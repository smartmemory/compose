// V2.1 approved repair 108: Escape in More > Display closes Display only. Run through ../packaged. Every project here is throwaway.
import { expect, test } from '@playwright/test';
import { world, watch, shot, tabTo } from '../test/helpers/v21-orientation-paths.js';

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

test('108 Escape in More > Display closes Display only and keeps the keyboard on it', async ({ page }) => {
  await run(page, 'repair-108', async ({ base }) => {
    await page.goto(base + '/?view=first');
    const more = page.getByTestId('header-overflow-trigger');
    const panel = page.getByTestId('header-overflow-panel');
    const display = panel.getByTestId('display-menu-trigger');
    const list = panel.getByTestId('display-menu-popover');
    await tabTo(page, more);
    await page.keyboard.press('Enter');
    await tabTo(page, display, { limit: 20 });
    // Escape on the Display button, then from an item inside the list.
    for (const inside of [null, panel.getByTestId('display-theme')]) {
      await page.keyboard.press('Enter');
      await expect(list).toBeVisible();
      if (inside) await tabTo(page, inside, { limit: 5 });
      await page.keyboard.press('Escape');
      await expect(list).toHaveCount(0);
      await expect(panel).toBeVisible();
      await expect(display).toBeFocused();
    }
    await shot(page, 'repair-108-display-closed');
    // With Display closed, Escape closes More as before.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    console.log('FOCUS AFTER CLOSING MORE ' + await page.evaluate(() => document.activeElement.dataset.testid || document.activeElement.tagName));
  });
});
