// T03. Compare plan labels to independent package receipts. No release actions.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initSandboxRepo } from '../test/helpers/git-sandbox.js';
import { handIn, recordHere, recordPackage } from '../lib/release-record.js';
import { makeSandbox, startServer, startCockpit, stopAll } from '../scripts/flows/flow-env.mjs';

function releases(root) {
  const { git } = initSandboxRepo(root);
  const products = ['shop', 'desk'].map(id => ({ id, root: id }));
  writeFileSync(join(root, '.compose/roadmap-portfolio.json'), JSON.stringify({ version: 1, products }));
  function add(project, code, description, fields) {
    const dir = join(root, project, 'docs/features', code);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'feature.json'), JSON.stringify({
      code, description, level: 'feature', links: [], status: 'PLANNED', ...fields,
    }));
  }
  add('shop', 'PATCH', 'Shop 3.0.4', { level: 'initiative', status: 'COMPLETE' });
  add('shop', 'EXPORT', 'Invoice download', { parent: 'PATCH', status: 'COMPLETE' });
  add('shop', 'SORT', 'Sort sales reports', { tags: ['v3.1'], status: 'COMPLETE' });
  add('desk', 'SORT', 'Sort open requests', { tags: ['3.1'], status: 'IN_PROGRESS' });
  add('shop', 'LATER', 'Read about 3.1');
  git('add', '.compose/roadmap-portfolio.json', 'shop', 'desk');
  git('commit', '-qm', 'Orders and support');
  const commit = git('rev-parse', 'HEAD');
  const hash = name => createHash('sha256').update(name).digest('hex');
  for (const name of ['order-client', 'order-server']) {
    const identity = { package: name, commit, version: '3.0.4', uncommitted: false, fingerprint: hash(name) };
    const now = new Date('2026-11-10T12:15:00Z');
    const file = { name: name + '.tgz', path: join(root, name + '.tgz'), sha256: hash(name + ' file'), at: now.toISOString() };
    recordPackage(root, { ...identity, file }, { now });
    if (name === 'order-client') {
      recordHere(root, 'served', identity, { by: 'Compose', now });
      const said = (step, environment, failed = false) => handIn(root, { step, environment, failed, by: 'operator', commit, fingerprint: identity.fingerprint }, { now });
      said('deployed', 'old.example.test');
      said('read_back', 'old.example.test', true);
      said('deployed', 'edge.example.test');
    }
  }
  const store = join(root, '.compose/data/records.json');
  const before = readFileSync(store);
  return () => {
    expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
    expect(readFileSync(store)).toEqual(before);
  };
}

test('compare versioned work and package records from Monitor without changing either', async ({ page }) => {
  const sb = makeSandbox('test-monitor-releases');
  const taken = new Set(), errors = [], writes = [], reads = [];
  let server, ui;
  try {
    const unchanged = releases(sb.ws);
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      if (path === '/api/release-record') reads.push(request.headers()['x-compose-workspace-id']);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && path !== '/api/desktop/access') writes.push(path);
    });
    await page.goto((ui ?? server).base + '/?view=first');
    const open = page.getByRole('button', { name: 'Releases', exact: true });
    await expect(open).toBeVisible({ timeout: 30000 });
    // No queue here, so Monitor opens on the project's features. monitor-project-switch checks the queue view.
    await expect(page.locator('.projectWork .reading-project')).toHaveText('Project ws');
    const url = page.url();
    expect(reads).toEqual([]);
    await open.click();
    const panel = page.getByRole('dialog', { name: 'Releases' });
    await expect(panel.locator('.reading-project')).toHaveText('Project ws');
    const version = panel.getByRole('combobox', { name: 'Version' });
    const products = panel.getByRole('combobox', { name: 'Roadmap product' });
    const records = panel.getByRole('region', { name: 'Package records' });
    await expect(records.locator('summary')).toHaveCount(2);
    await expect(records.locator('summary').filter({ hasText: 'order-client' })).toContainText('In use');
    await expect(records.locator('summary').filter({ hasText: 'order-server' })).not.toContainText('In use');
    await expect(panel).toContainText('Package records don’t list the changes inside');
    await expect(panel.getByRole('article')).toHaveCount(3);
    await expect(panel).not.toContainText('Read about 3.1');
    await version.selectOption('3.x');
    await products.selectOption('shop');
    await expect(panel.getByRole('article')).toHaveCount(2);
    await expect(panel).not.toContainText('Sort open requests');
    await version.selectOption('3.0.4');
    await expect(records.locator('summary')).toHaveCount(2);
    await expect(panel.getByRole('listitem')).toContainText('Invoice download');
    await records.locator('summary').filter({ hasText: 'order-client' }).click();
    await expect(records.getByText('Served', { exact: true })).toBeVisible();
    await expect(records).toContainText('Read back at old.example.testClaimed failed, no receipt');
    await expect(records).toContainText('Read back at edge.example.testNot recorded');
    await expect(records).toContainText('Contents unknown');
    const attempts = records.getByRole('button', { name: 'Show attempts at old.example.test' });
    await attempts.focus();
    await page.keyboard.press('Enter');
    await expect(records.getByRole('list', { name: 'Attempts at old.example.test' })).toContainText('no receipt');
    await expect(records.getByRole('button', { name: 'Hide attempts at old.example.test' })).toBeFocused();
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
    await version.selectOption('3.1.x');
    await expect(records).toContainText('No package record for 3.1.x in this reading');
    await expect(panel.getByRole('listitem')).toContainText('Sort sales reports');
    await expect(panel.getByRole('listitem')).toContainText('Complete');
    await products.selectOption('desk');
    await expect(panel.getByRole('listitem')).toContainText('Sort open requests');
    await expect(panel.getByRole('listitem')).toContainText('In progress');
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    expect(page.url()).toBe(url);
    expect(reads).toEqual(['ws']);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
    unchanged();
  } finally {
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
});

test('Releases discloses an incomplete reading and clears the warning after a real repair', async ({ page }) => {
  const sb = makeSandbox('test-incomplete-release');
  const taken = new Set();
  let server, ui;
  try {
    const { git } = initSandboxRepo(sb.ws);
    const path = code => join(sb.ws, 'docs/features', code);
    const write = (code, status) => {
      mkdirSync(path(code), { recursive: true });
      writeFileSync(join(path(code), 'feature.json'), status
        ? JSON.stringify({ code, description: code, status, tags: ['v2.1'] }) : '{');
    };
    write('FIRST-1', 'COMPLETE');
    write('SECOND-2', null);
    git('add', 'docs/features');
    git('commit', '-qm', 'One unreadable project record');
    server = await startServer(sb, taken);
    if (process.env.COMPOSE_PACKAGED_UI !== '1') ui = await startCockpit(sb, server, taken);
    await page.goto((ui ?? server).base + '/?view=first');
    await page.getByRole('button', { name: 'Releases', exact: true }).click({ timeout: 30000 });
    const panel = page.getByRole('dialog', { name: 'Releases' });
    const changes = panel.getByRole('region', { name: 'Roadmap changes' });
    await expect(changes.getByRole('alert')).toContainText('1 roadmap entry was excluded');
    await expect(changes).toContainText('1 complete · 1 visible');
    await expect(changes).not.toContainText('1 of 1 complete');
    write('SECOND-2', 'PLANNED');
    await panel.getByRole('button', { name: /refresh/i }).click();
    await expect(changes).toContainText('1 of 2 complete');
    await expect(changes.getByRole('alert')).toHaveCount(0);
  } finally {
    stopAll(ui?.child, server?.child);
    sb.remove();
  }
});
