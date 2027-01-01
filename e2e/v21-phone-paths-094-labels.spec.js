// V2.1 flow 094, what the first pass showed: the health panel's "missing" labels, and what the pages say over a
// longer server outage.
// The project is a throwaway with its own git folder and a hook of another program. The registry is never asked:
// the version answer comes from a cache file this test writes, and a forced refresh is offline.
import { test, expect } from '@playwright/test';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stopAll } from '../scripts/flows/flow-env.mjs';
import { gitSync } from '../test/helpers/git-sandbox.js';
import { DESKTOP, PHONE, world, pairPhone, shot, note, join } from '../test/helpers/v21-phone-paths.js';

const F = '094';
const HOOK = '#!/bin/sh\n# a hook of another program, made by this test\nexit 0\n';

function seed(sb, at) {
  gitSync(sb.ws, ['init', '-q']);
  mkdirSync(join(sb.ws, '.git/hooks'), { recursive: true });
  at.hook = join(sb.ws, '.git/hooks/pre-push');
  writeFileSync(at.hook, HOOK);
  chmodSync(at.hook, 0o755);
  const cache = join(sb.work, 'version-cache.json');
  writeFileSync(cache, JSON.stringify({ '@smartmemory/compose': { fetchedAt: Date.now(), latest: '99.0.0' } }));
  process.env.COMPOSE_VERSION_CACHE = cache;
  process.env.COMPOSE_VERSION_CHECK_OFFLINE = '1';
}

test.use({ channel: 'chrome', headless: true });

const focused = page => page.evaluate(() => {
  const e = document.activeElement;
  return e ? e.tagName + ' ' + (e.getAttribute('data-testid') || e.textContent.trim().slice(0, 40)) : null;
});
const text = async locator => (await locator.innerText()).replace(/\n+/g, ' | ');

test.describe('computer', () => {
  test.use(DESKTOP);

  test('each "missing" label in the health panel can be read', async ({ page }) => {
    const at = {};
    const w = await world(F, sb => seed(sb, at), { phoneAccess: false });
    try {
      await page.goto(w.base + '/?view=tree');
      const dot = page.getByTestId('env-health-dot');
      await expect(dot).toHaveAttribute('title', /Environment health: (ok|warn|error)/, { timeout: 60_000 });
      await dot.click();
      const panel = page.getByTestId('env-health-panel');
      await expect(panel).toBeVisible();
      await page.waitForTimeout(1000);
      const labels = await panel.locator('span', { hasText: /^missing/ }).evaluateAll(spans => spans.map(s => {
        const r = s.getBoundingClientRect();
        return { text: s.textContent, width: Math.round(r.width), lines: Math.round(r.height / parseFloat(getComputedStyle(s).lineHeight)) };
      }));
      note(F, 'missing labels', labels);
      await shot(page, F, '8-labels');
      expect(labels.length).toBeGreaterThan(0);
      expect(labels.filter(l => l.lines > 2), 'labels broken over more than two lines').toEqual([]);
    } finally { await w.stop(); }
  });

  test('what the header says a minute into a server outage', async ({ page }) => {
    const at = {};
    const w = await world(F, sb => seed(sb, at), { phoneAccess: false });
    try {
      await page.goto(w.base + '/?view=tree');
      const summary = page.getByTestId('header-status-summary');
      await expect(summary).toContainText('quiet', { timeout: 60_000 });
      stopAll(w.server.child);
      const seen = [];
      for (let i = 1; i <= 6; i++) { await page.waitForTimeout(10_000); seen.push(i * 10 + 's ' + await summary.innerText()); }
      await shot(page, F, '9-outage-60s');
      note(F, 'header status during outage', seen);
      expect(seen.at(-1), 'the header does not call an unreachable server quiet').not.toContain('quiet');
    } finally { await w.stop(); }
  });
});

test.describe('phone', () => {
  test.use(PHONE);

  test('the agents page drops its connection errors after the server is back', async ({ page }) => {
    const at = {};
    const w = await world(F, sb => seed(sb, at), { phoneAccess: true });
    try {
      await pairPhone(page, w);
      const lost = page.getByText('Connection lost. Waiting to refresh.');
      await expect(page.getByText('No pending gates.')).toBeVisible({ timeout: 30_000 });
      stopAll(w.server.child);
      await expect(lost.first()).toBeVisible({ timeout: 60_000 });
      w.server.child = (await w.server.restart()).child;
      const at0 = Date.now();
      await expect(lost).toHaveCount(0, { timeout: 90_000 });
      note(F, 'phone connection errors gone after', Math.round((Date.now() - at0) / 1000) + ' s');
      await shot(page, F, '10-phone-recovered');
    } finally { await w.stop(); }
  });
});
