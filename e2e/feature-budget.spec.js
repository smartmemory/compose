// P79. Cost edits use disposable feature records. Keep a start claim for the
// full journey so that even an erroneous continuation cannot dispatch a job.
import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';
import { claimBuildStart } from '../lib/build-start-claim.js';
import { recordOfFeature, takeLatestPlace } from '../lib/build-record.js';
import { setCeiling, readFeatureBudget } from '../lib/feature-budget.js';
import { appendEvent } from '../lib/dispatch-ledger.js';
import { VisionStore } from '../server/vision-store.js';
import { SettingsStore } from '../server/settings-store.js';

const featureCode = 'BUD-1';
const stamp = '2026-12-15T00:00:00Z';
const button = (box, name) => box.getByRole('button', { name, exact: true });

async function start(sb) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sb);
  const server = await startServer(sb);
  return { base: server.base, stop: () => stopAll(server.child) };
}

function seed(root, rule) {
  const data = join(root, '.compose/data');
  mkdirSync(data, { recursive: true });
  mkdirSync(join(root, 'docs/features', featureCode), { recursive: true });
  const title = 'Budget for invoice exports';
  writeFileSync(join(root, 'docs/features', featureCode, 'feature.json'), JSON.stringify({
    code: featureCode, status: 'PLANNED', level: 'feature', description: title, priority: 'P2', links: [],
  }));
  writeFileSync(join(root, 'ROADMAP.md'), [
    '# Roadmap', '', '## Phase 1: Invoices', '', '| # | Feature | Item | Status |', '|---|---|---|---|',
    '| 1 | BUD-1 | Budget for invoice exports | PLANNED |', '',
  ].join('\n'));
  const store = new VisionStore(data);
  const item = store.createItem({ title, type: 'feature' });
  store.updateLifecycle(item.id, { currentPhase: 'execute', featureCode });
  new SettingsStore(data, { phases: [{ id: 'execute' }] }).update({ budget: { at_ceiling: rule } });
  for (const usd of rule === 'warn' ? [null] : [3, null]) {
    appendEvent(root, { kind: 'dispatch', dispatch_id: 'test-call-' + usd, site: 'build-step', agent: 'claude',
      outcome: 'ok', feature_code: featureCode, build_id: 'test-original', usd, usd_source: usd == null ? null : 'reported' });
  }
  setCeiling(join(root, '.compose'), featureCode, { usd: 2, by: 'Test reviewer', revision: 0 });
  return data;
}

const run = (data, flowId, code = featureCode) => takeLatestPlace(data, {
  featureCode: code, flowId, mode: 'feature', startedAt: stamp, specPath: 'build.stratum.yaml',
  status: code === featureCode ? 'limit_reached' : 'running', steps: [],
}, { stampPid: false });

async function project(page, rule, check) {
  const sb = makeSandbox('test-budget');
  const errors = [], starts = [], edits = [];
  let ui, release;
  try {
    const data = seed(sb.ws, rule);
    release = claimBuildStart(sb.ws, featureCode, 'feature');
    const panel = page.getByTestId('budget-panel').filter({ visible: true }).first();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (r.url().endsWith('/api/build/start') && r.method() === 'POST') starts.push(r.postDataJSON());
      if (r.url().endsWith('/api/lifecycle/budget/ceiling')) edits.push([r.method(), r.postDataJSON()]);
    });
    const open = async () => {
      if (ui) { await page.goto('about:blank'); await ui.stop(); }
      ui = await start(sb);
      await page.goto(ui.base + '/?view=roadmap-map&rm=ws&rm_tab=list&rm_item=BUD-1');
      await expect(panel.getByTestId('budget-spend')).toBeVisible({ timeout: 30000 });
      await panel.scrollIntoViewIfNeeded();
    };
    await check({ data, panel, open, edits, starts, root: sb.ws });
    expect(errors).toEqual([]);
  } finally {
    try { await ui?.stop(); } finally {
      try { release?.(); } finally { sb.remove(); }
    }
  }
}

test('a limit edit stays on the same paused feature beside another build through restart', async ({ page }, info) => {
  await project(page, 'stop', async ({ data, open, panel, edits, starts, root }) => {
    run(data, 'test-original');
    run(data, 'test-neighbor', 'BUD-2');
    await open();
    const progress = panel.getByTestId('budget-progress');
    await expect(progress).toContainText('test-original');
    await expect(progress).not.toContainText('test-neighbor');
    await expect(progress.getByRole('meter')).toHaveAttribute('aria-valuetext', 'at least $3.00 of $2.00');
    await expect(panel.getByTestId('budget-warning')).toContainText('No new step starts');
    await expect(panel.getByTestId('budget-unpriced')).toContainText('1 call has no price');
    const resume = button(panel, 'Go on with the build');
    await expect(resume).toHaveCount(0);
    await button(panel, 'Change limit').click();
    const amount = panel.getByLabel('Limit in dollars');
    await amount.fill('7');
    // Change the actual record only after the browser commits to sending
    // the old observation. Both the request and response use the real server.
    await page.route('**/api/lifecycle/budget/ceiling', route => {
      run(data, 'test-replacement');
      return route.continue();
    }, { times: 1 });
    await button(panel, 'Save limit').click();
    await expect(progress).toContainText('test-replacement');
    await expect(amount).toHaveValue('7');
    await expect(button(panel, 'Use current build')).toBeVisible();
    expect(readFeatureBudget(root, featureCode).money.revision).toBe(1);
    expect(edits[0][1].expectedAttempt.flowId).toBe('test-original');
    await button(panel, 'Use current build').click();
    await button(panel, 'Save limit').click();
    await expect(resume).toBeVisible();
    expect(edits[1][1].expectedAttempt.flowId).toBe('test-replacement');
    await open();
    await expect(progress).toContainText('test-replacement');
    await expect(panel.getByTestId('budget-limit')).toHaveText('$7.00');
    await expect(resume).toBeVisible();
    await panel.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await expect(progress.getByRole('meter')).toBeInViewport();
    await expect(resume).toBeInViewport();
    expect(await resume.evaluate(el => getComputedStyle(el).backgroundColor !== getComputedStyle(el).color)).toBe(true);
    await page.screenshot({ path: info.outputPath('paused.png') });
    await button(panel, 'Remove limit').click();
    await expect(panel.getByTestId('budget-limit')).toHaveText('No limit set');
    expect(edits[2][0]).toBe('DELETE');
    expect(edits[2][1].expectedAttempt.flowId).toBe('test-replacement');
    expect(starts).toEqual([]);
    await page.route('**/api/build/start', route => {
      run(data, 'test-later');
      return route.continue();
    }, { times: 1 });
    await resume.click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toMatchObject({ featureCode, expectedFlowId: 'test-replacement', mode: 'feature' });
    await expect(progress).toContainText('test-later');
    await expect(panel.getByRole('alert')).toContainText('Nothing was started');
    expect(recordOfFeature(data, featureCode).status).toBe('limit_reached');
    expect(recordOfFeature(data, 'BUD-2').flowId).toBe('test-neighbor');
    expect(readFeatureBudget(root, featureCode).money.changes).toHaveLength(3);
  });
});

test('unpriced calls never render as zero or offer an unidentified restart at phone width', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await project(page, 'warn', async ({ data, panel, open, edits, starts }) => {
    run(data, null);
    await open();
    await expect(panel.getByTestId('budget-spend')).toHaveText('unknown');
    await expect(panel.getByRole('meter')).toHaveCount(0);
    await expect(panel).toContainText('Warn keeps work running');
    await expect(panel).toContainText('cannot be identified');
    await expect(button(panel, 'Go on with the build')).toHaveCount(0);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)).toBe(true);
    // Focus the action, as on a real keyboard visit. Check that the header and
    // bottom build strip leave its whole target available, not just the text.
    const edit = button(panel, 'Change limit');
    await edit.focus();
    await panel.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await expect(panel.getByTestId('budget-progress')).toBeInViewport();
    await page.screenshot({ path: info.outputPath('unknown.png') });
    expect(await edit.evaluate(el => {
      const r = el.getBoundingClientRect();
      return [r.top + 2, r.bottom - 2].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    })).toBe(true);
    expect(edits).toEqual([]);
    expect(starts).toEqual([]);
  });
});

test('an unanswered continuation survives a new limit and a tab reload without repeating the request', async ({ page }) => {
  await project(page, 'stop', async ({ data, open, panel, starts, root }) => {
    run(data, 'test-held');
    setCeiling(join(root, '.compose'), featureCode, { usd: 7, by: 'First reader', revision: 1 });
    await open();
    const resume = button(panel, 'Go on with the build');
    // Lose the request on the way out. Every subsequent status read reaches the real project.
    await page.route('**/api/build/start', route => route.abort('failed'), { times: 1 });
    await resume.click();
    const earlier = page.getByRole('region', { name: 'Earlier starts' }).filter({ hasText: featureCode }).first();
    await expect(earlier).toContainText('No receipt yet');
    expect(starts).toHaveLength(1);
    const request = starts[0].request;
    expect(starts[0].expectedFlowId).toBe('test-held');
    await expect(resume).toHaveCount(0);
    setCeiling(join(root, '.compose'), featureCode, { usd: 10, by: 'Second reader', revision: 2 });
    await page.reload();
    await expect(panel.getByTestId('budget-limit')).toHaveText('$10.00');
    await expect(earlier).toContainText('No receipt yet');
    await expect(resume).toHaveCount(0);
    await earlier.getByText('Check request details', { exact: true }).click();
    await expect(earlier.getByText(request, { exact: true })).toBeVisible();
    await expect(earlier).toContainText('Starting again could run the work twice');
    await button(earlier, 'Stop checking this request').click();
    await expect(resume).toBeEnabled();
    expect(starts).toHaveLength(1);
    expect(recordOfFeature(data, featureCode).status).toBe('limit_reached');
  });
});
