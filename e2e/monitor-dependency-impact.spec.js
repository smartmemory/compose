// T01. A decision holds a specific task. A second task has its own team
// follow-up. The plan states which work needs both of them.
import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, unit, format } from './decision-project.mjs';

function prepare({ ws, ops, add }) {
  const save = (path, value) => writeFileSync(path, JSON.stringify(value));
  const products = [{ id: 'billing', name: 'Billing', root: 'billing' }, { id: 'film', name: 'Video', root: 'film' }];
  save(join(ws, '.compose/roadmap-portfolio.json'), { version: 1, products });
  function feature(product, code, description, inputs = []) {
    const dir = join(ws, product, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    save(join(dir, 'feature.json'), {
      code, description, level: 'feature', status: 'PLANNED',
      links: inputs.map(to_code => ({ kind: 'depends_on', to_code })),
    });
  }
  feature('billing', 'OUT-1', 'Export account balances');
  feature('billing', 'CHECK-2', 'Review the export');
  feature('billing', 'NOTES-3', 'Release notes', ['OUT-1', 'CHECK-2']);
  feature('billing', 'HELLO-4', 'Welcome page');
  feature('film', 'OUT-1', 'Choose a cover');
  feature('film', 'NOTES-3', 'Publish a video', ['OUT-1']);
  const hold = (feature, title, held_reason, state) => ({
    title, feature, held_reason, state, target_release: '2.1.0',
    dispatched_at: new Date(Date.now() - 120000), held_at: new Date(Date.now() - 80000),
  });
  save(join(ops, 'queues', 'exports-units.json'), { units: {
    [unit]: hold('billing:OUT-1', 'Export account balances', 'Choose a format.', 'held'),
    'TEST-CHECK-1': hold('billing:CHECK-2', 'Review the export', 'Team follow-up on the totals.', 'blocked'),
  } });
  add(format);
}

for (const width of [1280, 320]) {
  test('inspect a shared target without answering or changing the plan at ' + width, async ({ page }) => {
    const writes = [], faults = [];
    page.on('pageerror', error => faults.push(error.message));
    page.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (!['GET', 'OPTIONS', 'HEAD'].includes(r.method()) && path.startsWith('/api/') && path !== '/api/desktop/access')
        writes.push([r.method(), path]);
    });
    await page.setViewportSize({ width, height: 844 });
    await project(page, async ({ ws, read }) => {
      const plan = join(ws, 'billing/docs/features/NOTES-3/feature.json');
      const original = readFileSync(plan, 'utf8');
      const waiting = page.getByRole('region', { name: 'Tasks waiting on a decision' });
      await expect(waiting).toContainText('Needed for Release notes', { timeout: 25000 });
      await expect(waiting).toContainText('Also needs Review the export');
      await expect(waiting.getByRole('link')).toHaveCount(1);
      const area = page.getByRole('region', { name: 'Project activity' });
      const period = area.getByLabel('Monitor period', { exact: true });
      const product = area.getByLabel('Product', { exact: true });
      await period.selectOption('7');
      await product.selectOption('billing');
      const start = page.url();
      await area.getByRole('button', { name: /Held or blocked in view/ }).click();
      const popup = page.getByRole('dialog', { name: 'Monitor evidence' });
      const team = popup.locator('.pm-row').filter({ hasText: 'Review the export' });
      await team.click();
      await expect(popup).toContainText('Team follow-up on the totals.');
      await expect(popup).toContainText('Also needs Export account balances');
      await expect(popup.getByRole('button', { name: /Which format/ })).toHaveCount(0);
      await popup.getByRole('button', { name: 'Back to records' }).click();
      await expect(team).toBeFocused();
      await popup.locator('.pm-row').filter({ hasText: 'Export account balances' }).click();
      await expect(popup).toContainText('Choose a format.');
      await expect(popup.getByRole('heading')).toHaveText('Billing');
      const impact = popup.getByRole('region', { name: 'Direct roadmap dependencies' });
      await expect(impact).toContainText('Also needs Review the export');
      await expect(impact).not.toContainText(/Publish a video|Welcome page/);
      const path = impact.getByRole('button', { name: 'View path to Release notes · billing:NOTES-3' });
      await path.press('Enter');
      const chart = page.getByRole('region', { name: 'Parallel paths' }).locator('.lp-chart');
      await expect(chart.locator('.lp-card')).toHaveCount(3);
      await expect(chart).toContainText('Release notes');
      await expect(chart).not.toContainText(/Publish a video|Choose a cover|Welcome page/);
      expect(new URL(page.url()).searchParams.get('rm_target')).toBe('billing:NOTES-3');
      await page.goBack();
      await expect(page).toHaveURL(start);
      await expect(path).toBeFocused();
      await expect(product).toHaveValue('billing');
      await expect(period).toHaveValue('7');
      expect(await popup.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await popup.getByRole('button', { name: /Which format/ }).click();
      const question = page.getByTestId('ask-test-format');
      await expect(question.getByRole('button', { name: 'PDF' })).toBeVisible();
      expect(read()).toMatchObject([{ id: format.id, status: 'open' }]);
      expect(readFileSync(plan, 'utf8')).toBe(original);
      expect(writes).toEqual([]);
      expect(faults).toEqual([]);
    }, { prepare, openTask: false });
  });
}

test('return to a later target when several features depend on this hold', async ({ page }) => {
  await project(page, async ({ read }) => {
    const area = page.getByRole('region', { name: 'Project activity' });
    await area.getByRole('button', { name: '1 held' }).click({ timeout: 20000 });
    const popup = page.getByRole('dialog', { name: 'Monitor evidence' });
    const group = popup.getByRole('region', { name: 'Direct roadmap dependencies' });
    const more = group.locator('details');
    await expect(more.locator('summary')).toHaveText('3 more targets');
    await more.locator('summary').click();
    const last = more.getByRole('button').last();
    const label = await last.getAttribute('aria-label');
    await last.press('Enter');
    await expect(page.getByRole('region', { name: 'Parallel paths' }).locator('.lp-chart')).toBeVisible();
    await page.goBack();
    await expect(last).toHaveAttribute('aria-label', label);
    await expect(last).toBeFocused({ timeout: 4000 });
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    expect(read()).toMatchObject([{ id: format.id, status: 'open' }]);
  }, { openTask: false, prepare(context) {
    prepare(context);
    for (let i = 1; i <= 4; i++) {
      const code = 'FOLLOW-' + i;
      const dir = join(context.ws, 'billing/docs/features', code);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'feature.json'), JSON.stringify({
        code, level: 'feature', description: 'Dependent report ' + i, status: 'PLANNED',
        links: [{ kind: 'depends_on', to_code: 'OUT-1' }],
      }));
    }
  } });
});
