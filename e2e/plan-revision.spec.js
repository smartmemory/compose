// Reviewed plan changes in Planning, over a real server and a made-up two-project portfolio.
// Both projects hold a BASE-1, so every shown code must say which project it means.
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { filing, filingProject, weekly, workspace } from '../test/helpers/filing-project.js';
import { saveProposal } from '../lib/planning-proposals.js';
import { editableFlow } from './editable-flow.mjs';

const sizes = [[320, 720], [390, 844], [1280, 900]];

async function open(sandbox) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sandbox);
  const service = await startServer(sandbox);
  return { base: service.base, stop: () => stopAll(service.child) };
}

async function world(page, prefix, run) {
  const sandbox = makeSandbox(prefix);
  const after = [];
  let ui;
  try {
    const p = filingProject({ after: fn => after.push(fn) }, sandbox);
    const policy = structuredClone(p.policy);
    for (const project of Object.values(policy.projects)) project.replan = { approve: true };
    const authorize = value => { if (value) process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(value); else delete process.env.COMPOSE_ROADMAP_POLICY; };
    authorize(policy);
    const saved = await p.save(weekly);
    for (const project of ['data', 'app']) {
      const command = filing(saved, project);
      p.apply(command, p.preview(command).digest);
    }
    const query = new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'drafts',
      rm_proposal: saved.id, rm_proposalRevision: saved.revision });
    ui = await open(sandbox);
    page.setDefaultTimeout(20000);
    const writes = [];
    page.on('request', r => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/roadmap/apply') writes.push(r.postDataJSON());
    });
    const restart = async value => {
      await page.goto('about:blank');
      await ui.stop();
      authorize(value);
      ui = await open(sandbox);
      await page.goto(ui.base + '/?' + query);
    };
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(ui.base + '/?' + query);
    await run({ p, policy, saved, writes, restart, base: () => ui.base, link: () => ui.base + '/?' + query });
  } finally {
    try { await ui?.stop(); } finally {
      for (const fn of after.reverse()) fn();
      sandbox.remove();
    }
  }
}

const review = page => page.getByRole('region', { name: 'Plan review' });
const receipt = (page, owner) => page.getByRole('region', { name: 'Approval receipt for ' + owner });
const named = (page, name) => review(page).getByRole('button', { name, exact: true });

async function compare(page, owner, reason) {
  const chosen = named(page, 'Plan for ' + owner);
  await expect(chosen).toBeVisible({ timeout: 30000 });
  if (await chosen.getAttribute('aria-pressed') !== 'true') await chosen.click();
  await review(page).getByLabel('Reason for this review').fill(reason);
  await named(page, 'Compare the plan for ' + owner).click();
  await expect(page.getByRole('region', { name: 'Comparison for ' + owner })).toBeVisible();
}

// Each size for width and overflow, then a tall window so the inner scroll pane shows the whole panel.
async function pictures(page, info, name) {
  const before = page.viewportSize();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await review(page).scrollIntoViewIfNeeded();
    expect(await review(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1), name + ' at ' + width).toBe(true);
    const dir = process.env.PLAN_PICTURES || info.outputDir;
    await page.screenshot({ path: join(dir, name + '-' + width + '-window.png') });
    await page.setViewportSize({ width, height: 3200 });
    await review(page).screenshot({ path: join(dir, name + '-' + width + '.png') });
  }
  await page.setViewportSize(before);
}

test('each project is compared and approved on its own, with codes that name their project', async ({ page }, info) => {
  await world(page, 'test_plan_approve', async ({ writes }) => {
    await compare(page, 'data', 'Check the totals before the screen');
    await expect(page.getByRole('region', { name: 'Comparison for data' })).toContainText('data/');
    await expect(named(page, 'Approve the plan for data')).toBeEnabled();
    expect(writes).toEqual([]);
    await pictures(page, info, 'compare-data');
    await named(page, 'Approve the plan for data').click();
    await expect(receipt(page, 'data')).toContainText('Version 1 approved');
    await expect(receipt(page, 'data')).toContainText('reviewer');
    await compare(page, 'app', 'Show the totals next');
    await expect(page.getByRole('region', { name: 'Comparison for app' })).toContainText('app/SHOW-1');
    await named(page, 'Approve the plan for app').click();
    await expect(receipt(page, 'app')).toContainText('Version 1 approved');
    await expect(receipt(page, 'app')).toContainText('Pending when approved');
    await expect(receipt(page, 'app')).toContainText('Pending now');
    expect(writes.map(cmd => [cmd.project, cmd.code])).toEqual([['data', 'SHOW-1'], ['app', 'SHOW-1']]);
    await pictures(page, info, 'approved-app');
  });
});

test('a lost reply stays unconfirmed through a reload and the retry repeats the same request', async ({ page }, info) => {
  await world(page, 'test_plan_lost', async ({ writes }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await compare(page, 'app', 'Keep the finished base');
    const network = await page.context().newCDPSession(page);
    const responses = [];
    try {
      await network.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/roadmap/apply', requestStage: 'Response' }] });
      network.on('Fetch.requestPaused', async ({ requestId, responseStatusCode }) => {
        responses.push(responseStatusCode);
        await network.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
      });
      await named(page, 'Approve the plan for app').click();
      // The pending block shows on the press itself, so wait for the reply to be lost.
      await expect(review(page).getByRole('alert')).toContainText('Approval unconfirmed');
      expect(responses).toEqual([200]);
      await expect(review(page)).toContainText('Approval for app is not confirmed');
    } finally { await network.detach(); }
    await page.reload();
    await expect(named(page, 'Retry the same approval')).toBeVisible({ timeout: 30000 });
    await expect(review(page)).toContainText('Request ' + writes[0].request);
    await expect(receipt(page, 'app')).toHaveCount(0);
    await expect(named(page, 'Compare the plan for app')).toHaveCount(0);
    await pictures(page, info, 'unconfirmed');
    await named(page, 'Retry the same approval').click();
    await expect(review(page)).not.toContainText('is not confirmed');
    await expect(receipt(page, 'app')).toContainText('Version 1 approved');
    await expect(review(page).getByRole('group', { name: 'Approved versions' }).getByRole('button')).toHaveCount(1);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await pictures(page, info, 'recovered');
  });
});

test('a changed plan voids the comparison, and an earlier version stays reachable on return', async ({ page }, info) => {
  await world(page, 'test_plan_return', async ({ p, writes, link }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await compare(page, 'app', 'First plan');
    await named(page, 'Approve the plan for app').click();
    await expect(receipt(page, 'app')).toContainText('Version 1 approved');
    await compare(page, 'app', 'Second plan');
    p.write('app', 'BASE-1', { priority: 'P3' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(review(page)).toContainText('Compare again before approving');
    await expect(named(page, 'Approve the plan for app')).toHaveCount(0);
    await pictures(page, info, 'void');
    await named(page, 'Compare the plan for app').click();
    await named(page, 'Approve the plan for app').click();
    await expect(receipt(page, 'app')).toContainText('Version 2 approved');
    await named(page, 'Version 1').focus();
    await page.keyboard.press('Enter');
    await expect(receipt(page, 'app')).toContainText('Reason · First plan');
    const chosen = page.url();
    expect(new URL(chosen).searchParams.get('rm_planVersion')).toBe('1');
    await expect(review(page).getByRole('link', { name: 'Link to version 1' })).toHaveAttribute('href', chosen);
    await page.goto(link().replace('rm_tab=drafts', 'rm_tab=work'));
    await page.goBack();
    await expect(receipt(page, 'app')).toContainText('Reason · First plan', { timeout: 30000 });
    await page.goto('about:blank');
    await page.goto(chosen);
    await expect(receipt(page, 'app')).toContainText('Reason · First plan', { timeout: 30000 });
    await expect(named(page, 'Version 1')).toHaveAttribute('aria-pressed', 'true');
    await review(page).getByText('Approved comparison', { exact: true }).click();
    await expect(page.getByRole('region', { name: 'Approved comparison for app' })).toBeVisible();
    expect(writes).toHaveLength(2);
    await pictures(page, info, 'version-one');
  });
});

test('a revoked approver and a superseded proposal keep the receipt and offer no approval', async ({ page }, info) => {
  await world(page, 'test_plan_revoked', async ({ p, policy, saved, writes, restart }) => {
    await compare(page, 'app', 'Approved before the change');
    await named(page, 'Approve the plan for app').click();
    await expect(receipt(page, 'app')).toContainText('Version 1 approved');
    const revoked = structuredClone(policy);
    revoked.projects.app.replan = { approve: false };
    await restart(revoked);
    await named(page, 'Plan for app').click();
    await expect(review(page)).toContainText('not permitted to approve it');
    await expect(receipt(page, 'app')).toContainText('Approved before the change');
    await compare(page, 'app', 'Still allowed to read');
    await expect(named(page, 'Approve the plan for app')).toHaveCount(0);
    await pictures(page, info, 'revoked');
    await restart(null);
    await named(page, 'Plan for app').click();
    await expect(review(page)).toContainText('no roadmap permission for any project here');
    await expect(review(page)).toContainText('It starts no work');
    await expect(review(page).getByRole('button', { name: /^(Compare|Approve) the plan/ })).toHaveCount(0);
    await pictures(page, info, 'no-permission');
    await restart(revoked);
    await expect(named(page, 'Plan for app')).toBeVisible({ timeout: 30000 });
    await saveProposal(p.root, { id: saved.id, of: saved.revision, request: randomUUID(), source: p.graph().revision,
      content: { ...weekly, name: 'Weekly summary, second draft', outputs: [],
        items: [{ id: { workspace, project: 'app', work: 'CARD-2' }, title: 'Show later totals', needs: [] }] } }, 'planner', p.graph);
    await restart(policy);
    await named(page, 'Plan for app').click();
    await expect(review(page)).toContainText('Only the latest open revision can be compared.');
    await expect(receipt(page, 'app')).toContainText('Approved before the change');
    await expect(named(page, 'Compare the plan for app')).toHaveCount(0);
    expect(writes).toHaveLength(1);
    await pictures(page, info, 'superseded');
  });
});

test('under Compare waves the same review compares and approves the selected target', async ({ page }, info) => {
  await world(page, 'test_plan_waves', async ({ writes, base }) => {
    await page.goto(base() + '/?' + new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'work',
      rm_mode: 'waves', rm_selection: 'target', rm_target: 'app:SHOW-1', rm_simulation: '2' }));
    await compare(page, 'app', 'Approve from the wave comparison');
    expect(writes).toEqual([]);
    await named(page, 'Approve the plan for app').click();
    await expect(receipt(page, 'app')).toContainText('Version 1 approved');
    expect(writes).toHaveLength(1);
    await pictures(page, info, 'waves');
  });
});
