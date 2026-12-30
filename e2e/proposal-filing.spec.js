// A real two-project portfolio. One interrupted answer must never become
// two approvals. The browser reopens the original receipt after restart.
import { expect, test } from '@playwright/test';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { filing, filingProject, weekly, workspace } from '../test/helpers/filing-project.js';
import { editableFlow } from './editable-flow.mjs';

async function open(sandbox) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sandbox);
  const service = await startServer(sandbox);
  return { base: service.base, stop: () => stopAll(service.child) };
}

test('a partial filing stays readable through reload, then recovers only the original approval', async ({ page }, info) => {
  const sandbox = makeSandbox('test_partial_proposal');
  const after = [], writes = [];
  let ui;
  try {
    const p = filingProject({ after: fn => after.push(fn) }, sandbox);
    const saved = await p.save(weekly);
    const data = filing(saved, 'data'), app = filing(saved, 'app');
    const first = p.apply(data, p.preview(data).digest);
    const { digest } = p.preview(app);
    p.apply(app, digest);
    // Restore the exact state between the two replacements of the second filing.
    const entry = p.events()[1];
    const previous = entry.changes.find(change => change.before !== null);
    const folder = join(p.root, '.compose/roadmap-changes');
    const pending = join(folder, 'pending.json');
    renameSync(join(folder, '0000000002.json'), pending);
    writeFileSync(join(p.root, previous.path), previous.before);
    const interrupted = readFileSync(pending);
    page.on('request', r => {
      if (r.method() === 'POST' && /^\/api\/(roadmap|build)\//.test(new URL(r.url()).pathname))
        writes.push([new URL(r.url()).pathname, r.postDataJSON()]);
    });
    ui = await open(sandbox);
    await page.setViewportSize({ width: 320, height: 720 });
    const query = new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'drafts',
      rm_proposal: saved.id, rm_proposalRevision: saved.revision });
    await page.goto(ui.base + '/?' + query);
    const area = page.getByRole('region', { name: 'File in backlog' });
    const recover = area.getByRole('button', { name: 'Recover approved filing for app' });
    await expect(recover).toBeEnabled({ timeout: 30000 });
    await page.reload();
    await expect(recover).toBeEnabled({ timeout: 30000 });
    await expect(area).toContainText('1 of 2 projects filed');
    await expect(area).not.toContainText('Write access required for app');
    await expect(area).toContainText('Approved · Recovery needed');
    expect(readFileSync(pending)).toEqual(interrupted);
    expect(p.events().map(event => event.checksum)).toEqual([first.receipt.checksum]);
    expect(writes).toEqual([]);
    await recover.focus();
    await expect(recover).toBeInViewport();
    await page.screenshot({ path: info.outputPath('recovery.png') });
    await page.keyboard.press('Enter');
    await expect(area).toContainText('2 of 2 projects filed', { timeout: 20000 });
    await expect(recover).toHaveCount(0);
    expect(writes).toEqual([['/api/roadmap/apply', { ...app, digest }]]);
    expect(p.events().map(event => event.request)).toEqual([data.request, app.request]);
    expect(p.read('app', 'SHOW-1').links.map(edge => edge.to_code)).toEqual(['BASE-1', 'CARD-1']);
  } finally {
    try { await ui?.stop(); } finally {
      for (const fn of after.reverse()) fn();
      sandbox.remove();
    }
  }
});

test('a producer and its consumer get separate approvals, recover a lost reply and return from History', async ({ page }, info) => {
  const sandbox = makeSandbox('test_compose_proposal');
  const after = [];
  let ui;
  try {
    const project = filingProject({ after: fn => after.push(fn) }, sandbox);
    const { id, revision } = await project.save(weekly);
    const link = '/?' + new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'drafts',
      rm_proposal: id, rm_proposalRevision: revision });
    const writes = [];
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && (path.startsWith('/api/roadmap/') || path.startsWith('/api/build/')))
        writes.push([path, request.postDataJSON()?.project]);
    });
    ui = await open(sandbox);
    await page.setViewportSize({ width: 1320, height: 910 });
    await page.goto(ui.base + link);
    page.setDefaultTimeout(20000);
    const filing = page.getByRole('region', { name: 'File in backlog' });
    const button = name => filing.getByRole('button', { name, exact: true });
    const capture = async name => {
      await filing.scrollIntoViewIfNeeded();
      await filing.screenshot({ path: info.outputPath(name + '.png') });
    };
    await expect(button('Review changes for data')).toBeEnabled({ timeout: 30000 });
    await expect(button('Review changes for app')).toHaveCount(0);
    await expect(filing).toContainText('Waiting for data/READ-1');
    await button('Review changes for data').focus();
    await page.keyboard.press('Enter');
    await expect(button('File 1 change in data')).toBeEnabled();
    await expect(filing).toContainText('35 min');
    await capture('producer');
    expect(project.events()).toEqual([]);
    // Drop only the successful browser reply. Replaying the request outside
    // Chrome does not preserve the normal local desktop session.
    const network = await page.context().newCDPSession(page);
    const responses = [];
    try {
      await network.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/roadmap/apply', requestStage: 'Response' }] });
      network.on('Fetch.requestPaused', async ({ requestId, responseStatusCode }) => {
        responses.push(responseStatusCode);
        await network.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
      });
      await button('File 1 change in data').click();
      await expect(button('Check filing receipts')).toBeEnabled();
      expect(responses).toEqual([200]);
    } finally { await network.detach(); }
    await button('Check filing receipts').click();
    await expect(button('Review changes for app')).toBeEnabled();
    await expect(filing).toContainText('1 of 2 projects filed');
    expect(project.events().map(row => row.project)).toEqual(['data']);
    await capture('partial');
    await page.goto('about:blank');
    await ui.stop();
    ui = await open(sandbox);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ui.base + link);
    await expect(button('Review changes for app')).toBeEnabled({ timeout: 30000 });
    await expect(button('Review changes for data')).toHaveCount(0);
    await button('Review changes for app').click();
    await expect(button('File 2 changes in app')).toBeEnabled();
    await expect(filing).toContainText('Count a repeated event only once.');
    await expect(filing).toContainText('data/READ-1');
    expect(await filing.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await capture('consumer');
    await button('File 2 changes in app').click();
    await expect(filing).toContainText('2 of 2 projects filed', { timeout: 15000 });
    await page.reload();
    await expect(button('History for app/CARD-1')).toBeEnabled({ timeout: 15000 });
    await capture('filed');
    await button('History for app/CARD-1').click();
    await expect(page.getByText('Compose · Proposal filed', { exact: false }).first()).toBeVisible({ timeout: 15000 });
    expect(new URL(page.url()).searchParams.get('rm_event')).toBe('change-2-app:CARD-1');
    await page.goBack();
    await expect(filing).toContainText('2 of 2 projects filed', { timeout: 15000 });
    expect(new URL(page.url()).searchParams.get('rm_proposalRevision')).toBe(revision);
    expect(writes).toEqual([['/api/roadmap/preview', 'data'], ['/api/roadmap/apply', 'data'],
      ['/api/roadmap/preview', 'app'], ['/api/roadmap/apply', 'app']]);
    expect(project.events().map(row => row.project)).toEqual(['data', 'app']);
    expect(project.read('app', 'CARD-1').links).toEqual([{ kind: 'depends_on', to_code: 'READ-1', to_project: 'data' }]);
    expect(project.read('app', 'SHOW-1').commitment).toBe('backlog');
  } finally {
    try { await ui?.stop(); } finally {
      for (const fn of after.reverse()) fn();
      sandbox.remove();
    }
  }
});
