// Follow one real archived change through both package readers. No publication, network job or deployment.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';
import { code, landedWork, pack, withdrawApproval } from '../test/helpers/release-archive.js';
import { runRelease } from '../lib/release-cli.js';
import { digest } from '../lib/work-contracts.js';

for (const parts of [1, 2]) test(`a reviewed change of ${parts} repositories in a real offline archive agrees in Monitor and Review`, async ({ page }, info) => {
  const sb = makeSandbox('release-proof');
  const after = [], errors = [], writes = [], reads = [];
  let server, ui;
  try {
    const w = await landedWork({ after: fn => after.push(fn) }, { parts });
    const revision = digest(readFileSync(join(w.root, 'docs/features', code, 'feature.json')));
    const archive = pack(w, 'published-nowhere');
    const messages = [];
    const log = msg => messages.push(msg);
    expect(await runRelease(w.root, ['packed', archive], { out: log, err: log }), messages.join('\n')).toBe(0);
    sb.ws = w.root;
    // The two-repository work is also taken back by its reviewer after it was packed.
    if (parts === 2) withdrawApproval(w);
    const taken = new Set();
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    const base = (ui ?? server).base;
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      const url = new URL(r.url());
      if (url.pathname === '/api/release-record') reads.push([r.headers()['x-compose-workspace-id'], url.searchParams.get('destinations')]);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method()) && url.pathname !== '/api/desktop/access') writes.push(url.pathname);
    });
    await page.goto(base + '/?view=first');
    await page.getByRole('button', { name: 'Releases', exact: true }).click({ timeout: 30000 });
    const panel = page.getByRole('dialog', { name: 'Releases' });
    const records = panel.getByRole('region', { name: 'Package records' });
    await records.locator('summary').filter({ hasText: 'test-release-items' }).click({ timeout: 15000 });
    const monitor = records.getByRole('list', { name: 'Changes proved in this package' });
    const check = async list => {
      await expect(list.getByRole('listitem')).toHaveCount(1);
      await expect(list).toContainText(code);
      await expect(list).toContainText('app · client');
      await expect(list).toContainText(parts === 2 ? '1 of 2 parts verified' : '1 of 1 part verified');
      await expect(list).toContainText('reviewed ' + w.A.client.slice(0, 7));
      await expect(list).toContainText('landed ' + w.A.client.slice(0, 7));
      if (parts === 2) await expect(list).toContainText('Approval withdrawn since this package was recorded');
      else await expect(list).not.toContainText('Approval');
    };
    await check(monitor);
    await expect(monitor).toContainText('filed revision ' + revision.slice(0, 7));
    await expect(records).not.toContainText('Running now');
    await expect(records).not.toContainText('In use');
    await expect(records).not.toContainText('Contents unknown');
    await panel.screenshot({ path: info.outputPath('monitor-proof.png') });
    await page.keyboard.press('Escape');
    await page.goto(base + '/?view=validate');
    const review = page.getByTestId('release-record');
    await expect(review).toBeVisible({ timeout: 30000 });
    const proof = review.getByTestId('release-contents');
    await expect(proof).toBeVisible({ timeout: 15000 });
    await check(proof);
    await expect(review).not.toContainText('In use');
    await review.screenshot({ path: info.outputPath('review-proof.png') });
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(reads.every(([workspace, option]) => workspace === w.name && option === '1')).toBe(true);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    try { await stopAll(ui?.child, server?.child); } finally {
      for (const fn of after.reverse()) fn();
      sb.remove();
    }
  }
});
