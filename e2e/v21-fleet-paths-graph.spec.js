// COMP-V21-1 fleet paths 077b: the lane graph buttons can be read in light, dark and higher contrast, in every state.
// Run: ../packaged npx playwright test --config e2e/playwright.config.js e2e/v21-fleet-paths-graph.spec.js
import { test, expect } from '@playwright/test';
import { stage, shot } from '../test/helpers/v21-fleet-paths.js';
import { laneFixture } from '../test/helpers/v21-fleet-paths-lane.js';

/** Contrast of each label against what is painted behind it: translucent layers are laid over the ones below. */
const measure = (nodes) => nodes.map((node) => {
  const rgba = (css) => { const [r, g, b, a = 1] = css.match(/[\d.]+/g).map(Number); return [r, g, b, a]; };
  const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const lum = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const layers = [];
  for (let el = node; el; el = el.parentElement) {
    const bg = rgba(getComputedStyle(el).backgroundColor);
    if (bg[3] > 0) layers.push(bg);
    if (bg[3] === 1) break;
  }
  const back = layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255]);
  const text = over(rgba(getComputedStyle(node).color), back);
  const [hi, lo] = [lum(text), lum(back)].sort((a, b) => b - a);
  return [node.innerText, Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100];
});

const LOOKS = {
  light: ['theme-light'], dark: ['dark'],
  'light-high': ['theme-light', 'contrast-high'], 'dark-high': ['dark', 'contrast-high'],
};

test('077b the lane graph buttons can be read, in every look and state', async ({ page }) => {
  const at = await stage('fp077r', (sb) => laneFixture(sb.ws));
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(at.base + '/?view=ops');
    await page.getByTestId('ops-pane-forge').click();
    const graph = page.getByRole('region', { name: 'Dependency graph' });
    await expect(graph.getByRole('button', { name: 'Fit', exact: true })).toBeVisible();
    const button = (name) => graph.getByRole('button', { name, exact: true });
    const names = ['Zoom out', 'Fit to view', 'Zoom in'];
    const table = {};
    const read = async (key, locator) => {
      await page.waitForTimeout(300); // past the colour transition
      table[key] = await locator.evaluateAll(measure);
    };
    const all = graph.locator('button').filter({ hasText: /\S/ });
    for (const [look, classes] of Object.entries(LOOKS)) {
      // The classes the page wears for each display choice (src/lib/projectDisplay.js).
      await page.evaluate((wear) => {
        const root = document.documentElement;
        root.classList.remove('dark', 'theme-light', 'contrast-high');
        root.classList.add(...wear);
      }, classes);
      await page.mouse.move(0, 0);
      await read(look + ' idle', all);
      await shot(page, '077b-' + look);
      for (const title of names) {
        const one = graph.getByTitle(title);
        await one.hover();
        await read(`${look} hover ${title}`, one);
        await page.mouse.down();
        await read(`${look} pressed ${title}`, one);
        await page.mouse.up();
        await page.mouse.move(0, 0);
        await one.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(one).toBeFocused();
        await read(`${look} keyboard focus ${title}`, one);
      }
      await button('tree').click();
      await page.mouse.move(0, 0);
      await read(look + ' tree view', all);
      await shot(page, '077b-' + look + '-tree');
      await button('graph').click();
    }
    const flat = Object.entries(table).flatMap(([state, rows]) => rows.map(([label, ratio]) => ({ state, label, ratio })));
    for (const [state, rows] of Object.entries(table)) console.log(state, JSON.stringify(rows));
    expect(flat.length).toBeGreaterThan(40);
    expect(flat.filter((row) => row.ratio < 4.5)).toEqual([]);
  } finally { at.stop(); }
});
