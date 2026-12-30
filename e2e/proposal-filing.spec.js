// A real two-project portfolio. One interrupted answer must never become
// two approvals. The browser reopens the original receipt after restart.
import { expect, test } from '@playwright/test';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { filing, filingProject, weekly, workspace } from '../test/helpers/filing-project.js';
import { editableFlow } from './editable-flow.mjs';

async function open(sandbox) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sandbox);
  const service = await startServer(sandbox);
  return { base: service.base, stop: () => stopAll(service.child) };
}

test('a partial filing stays readable through reload and needs a separate approval after recovery', async ({ page }, info) => {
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
    const recover = page.getByRole('button', { name: 'Recover filing for app' });
    await expect(recover).toBeEnabled({ timeout: 30000 });
    await page.reload();
    await expect(recover).toBeEnabled({ timeout: 30000 });
    await expect(area).toContainText('1 of 2 projects filed');
    await expect(area).not.toContainText('Write access required for app');
    await expect(area).toContainText('Approved · Recovery needed');
    await expect(area.getByRole('button', { name: /Retry same filing|Recover approved filing/ })).toHaveCount(0);
    expect(readFileSync(pending)).toEqual(interrupted);
    expect(p.events().map(event => event.checksum)).toEqual([first.receipt.checksum]);
    expect(writes).toEqual([]);
    await recover.focus();
    await expect(recover).toBeInViewport();
    await page.screenshot({ path: info.outputPath('recovery.png') });
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Partial filing undone for app/)).toBeVisible({ timeout: 20000 });
    await expect(area).toContainText('1 of 2 projects filed', { timeout: 20000 });
    await expect(recover).toHaveCount(0);
    expect(writes).toEqual([['/api/roadmap/recover-filing', { workspace, project: 'app', checksum: entry.checksum }]]);
    expect(existsSync(pending)).toBe(false);
    expect(existsSync(p.file('app', 'CARD-1'))).toBe(false);
    expect(readFileSync(join(p.root, previous.path), 'utf8')).toBe(previous.before);
    expect(p.events().map(event => event.checksum)).toEqual([first.receipt.checksum]);
    await area.getByRole('button', { name: 'Review changes for app' }).click();
    await area.getByRole('button', { name: 'File 2 changes in app' }).click();
    await expect(area).toContainText('2 of 2 projects filed', { timeout: 20000 });
    expect(writes.map(([path]) => path)).toEqual(['/api/roadmap/recover-filing', '/api/roadmap/preview', '/api/roadmap/apply']);
    expect(writes[2][1].request).toBe(writes[1][1].request);
    expect(writes[2][1].request).not.toBe(app.request);
    expect(p.events().map(event => event.request)).toEqual([data.request, writes[2][1].request]);
    expect(p.read('app', 'SHOW-1').links.map(edge => edge.to_code)).toEqual(['BASE-1', 'CARD-1']);
  } finally {
    try { await ui?.stop(); } finally {
      for (const fn of after.reverse()) fn();
      sandbox.remove();
    }
  }
});

test('recovery from the roadmap keeps a complete filing without the draft and survives a lost reply', async ({ page }, info) => {
  const sandbox = makeSandbox('test_recovery_no_draft');
  const after = [], writes = [];
  let ui;
  try {
    const p = filingProject({ after: fn => after.push(fn) }, sandbox);
    const saved = await p.save(weekly);
    const data = filing(saved, 'data');
    const first = p.apply(data, p.preview(data).digest).receipt;
    const dir = join(p.root, '.compose/roadmap-changes');
    renameSync(join(dir, '0000000001.json'), join(dir, 'pending.json'));
    const draft = join(p.root, '.compose/data/records.json');
    renameSync(draft, draft + '.saved');
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.policy, actor: 'another reviewer' });
    ui = await open(sandbox);
    page.on('request', r => {
      if (r.method() === 'POST' && /^\/api\/(roadmap|build|research)\//.test(new URL(r.url()).pathname))
        writes.push([new URL(r.url()).pathname, r.postDataJSON()]);
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ui.base + '/?view=roadmap-map&rm=' + workspace);
    const message = page.getByRole('region', { name: 'Recover interrupted filing' });
    const recover = message.getByRole('button', { name: 'Recover filing for data' });
    await expect(recover).toBeEnabled({ timeout: 30000 });
    await expect(message).toContainText('Earlier receipts stay in place');
    expect(await message.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await message.screenshot({ path: info.outputPath('recovery-no-draft.png') });
    expect(p.events()).toEqual([]);
    expect(writes).toEqual([]);
    const network = await page.context().newCDPSession(page);
    const responses = [];
    try {
      await network.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/roadmap/recover-filing', requestStage: 'Response' }] });
      network.on('Fetch.requestPaused', async ({ requestId, responseStatusCode }) => {
        responses.push(responseStatusCode);
        await network.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
      });
      await recover.click();
      await expect(message.getByRole('alert')).toContainText('Retry');
      expect(responses).toEqual([200]);
    } finally { await network.detach(); }
    const check = page.waitForResponse(r => new URL(r.url()).pathname === '/api/roadmap/reader' && r.status() === 200);
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await check;
    await expect(message).toHaveCount(0);
    expect(writes).toEqual([['/api/roadmap/recover-filing', { workspace, project: 'data', checksum: first.checksum }]]);
    expect(p.events().map(row => row.checksum)).toEqual([first.checksum]);
    expect(p.events()[0].actor).toBe('reviewer');
    expect(existsSync(p.file('app', 'CARD-1'))).toBe(false);
  } finally {
    try { await ui?.stop(); } finally {
      for (const fn of after.reverse()) fn();
      sandbox.remove();
    }
  }
});

test('on returning to a changed roadmap, continue only the unfiled project in an editable revision', async ({ page }, info) => {
  const sandbox = makeSandbox('test_remaining_proposal');
  const after = [], writes = [];
  let ui;
  try {
    const p = filingProject({ after: fn => after.push(fn) }, sandbox);
    const saved = await p.save(weekly);
    const data = filing(saved, 'data');
    const first = p.apply(data, p.preview(data).digest).receipt;
    const original = readFileSync(p.file('data', 'READ-1'));
    ui = await open(sandbox);
    page.on('request', r => {
      if (r.method() === 'POST' && /^\/api\/(roadmap|build|research)\//.test(new URL(r.url()).pathname))
        writes.push([new URL(r.url()).pathname, r.postDataJSON()]);
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    page.setDefaultTimeout(20000);
    const query = new URLSearchParams({ view: 'roadmap-map', rm: workspace, rm_tab: 'drafts',
      rm_proposal: saved.id, rm_proposalRevision: saved.revision });
    await page.goto(ui.base + '/?' + query);
    const area = page.getByRole('region', { name: 'File in backlog' });
    const review = area.getByRole('button', { name: 'Review changes for app' });
    await expect(review).toBeEnabled({ timeout: 30000 });
    p.write('app', 'BASE-1', { priority: 'P3' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(area).toContainText('changed after partial filing');
    await expect(review).toHaveCount(0);
    await expect(area).toContainText('1 of 2 projects filed');
    await area.screenshot({ path: info.outputPath('hold.png') });
    const resume = area.getByRole('button', { name: 'Continue with remaining work' });
    await resume.click();
    const editor = page.getByRole('form', { name: 'Proposal editor' });
    await expect(editor.getByLabel('Code 1')).toHaveValue('CARD-1');
    await expect(editor.getByLabel('Code 2')).toHaveCount(0);
    await expect(editor).toContainText('Needs test-filing/data/READ-1');
    await expect(editor.getByLabel('Producer 1')).toHaveValue('test-filing/data/READ-1');
    await expect(editor.getByLabel('Acceptance check 1')).toHaveValue(weekly.outputs[0].check);
    await editor.getByRole('button', { name: 'Discard edits' }).click();
    await resume.click();
    await editor.getByLabel('Title 1').fill('Show corrected totals');
    expect(writes).toEqual([]);
    await editor.getByRole('button', { name: 'Save revision' }).click();
    await expect(area).toContainText('0 of 1 project filed');
    await expect(review).toBeEnabled();
    await expect(area.getByRole('button', { name: 'Review changes for data' })).toHaveCount(0);
    expect(writes.map(([path]) => path)).toEqual(['/api/research/proposals']);
    expect(p.events().map(row => row.checksum)).toEqual([first.checksum]);
    const revision = new URL(page.url()).searchParams.get('rm_proposalRevision');
    expect(revision).not.toBe(saved.revision);
    await review.click();
    await expect(area).toContainText('Show corrected totals');
    await expect(area).toContainText('data/READ-1');
    await area.getByRole('button', { name: 'File 2 changes in app' }).click();
    await expect(area).toContainText('1 of 1 project filed');
    expect(writes.slice(1).map(([path, cmd]) => [path, cmd.project, cmd.revision])).toEqual([
      ['/api/roadmap/preview', 'app', revision], ['/api/roadmap/apply', 'app', revision],
    ]);
    expect(readFileSync(p.file('data', 'READ-1'))).toEqual(original);
    expect(p.read('app', 'BASE-1').priority).toBe('P3');
    expect(p.read('app', 'CARD-1').links[0]).toEqual({ kind: 'depends_on', to_project: 'data', to_code: 'READ-1' });
    await page.getByLabel('Saved revision').selectOption(saved.revision);
    await expect(area.getByRole('button', { name: 'History for data/READ-1' })).toBeEnabled();
    await expect(resume).toHaveCount(0);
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
