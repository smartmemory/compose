// Workflow 062: QA scope -> active build or selected feature -> affected routes, adjacent routes and unmapped files.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { withApp } from '../test/helpers/v21-plan-paths-app.js';
import { prepareScopeProject } from '../test/helpers/v21-plan-paths-qa.js';
import { prepareReviewProject } from '../test/helpers/v21-plan-paths-review.js';

const openScope = async (page) => {
  await page.getByRole('button', { name: 'Review' }).first().click();
  await page.getByRole('tab', { name: 'QA scope' }).first().click();
};
const focus = async (page, base, title) => {
  await page.goto(base + '/?view=tree');
  await page.getByText(title).first().click();
  await page.getByRole('button', { name: /^Focus/ }).first().click();
  await openScope(page);
};

test('062 the active build, a selected feature, no record, a damaged record and a stopped server', async ({ page }) => {
  await withApp(page, '062', async ({ page, app, shot, writes, changes }) => {
    const view = page.getByTestId('qa-scope-view');
    await page.goto(app.base + '/?view=tree');
    await openScope(page);
    await expect(view).toContainText('QA Scope · EXPORT-STORE-1');
    await expect(view.getByTestId('qa-scope-affected')).toContainText('/exports/');
    await expect(view.getByTestId('qa-scope-unmapped')).toContainText('lib/region.ts');
    await expect(view.getByTestId('qa-scope-evidence')).toContainText('2 changed files.');
    await expect(view.getByTestId('qa-scope-evidence')).toContainText('Test runs and outcomes are unverified here.');
    await expect(view.getByTestId('qa-scope-compared')).toHaveText('The compared commits are not recorded.');
    await shot('1-active-build');
    expect(changes()).toEqual([]);

    await focus(page, app.base, 'Tell people when an export is ready');
    await expect(view).toContainText('QA Scope · EXPORT-NOTICE-1');
    await expect(view.getByTestId('qa-scope-empty-diff')).toContainText('No filesChanged recorded');
    await expect(view.getByTestId('qa-scope-affected')).toHaveCount(0);
    await shot('2-selected-no-files');

    writeFileSync(join(app.root, 'docs/features/EXPORT-NOTICE-1/feature.json'), '{ broken\n');
    await page.getByTestId('qa-scope-refresh').click();
    await expect(view.getByTestId('qa-scope-unavailable')).toContainText('Scope unavailable.');
    await shot('3-damaged-record');

    app.server.child.kill('SIGKILL');
    await page.getByTestId('qa-scope-refresh').click();
    await expect(view.getByTestId('qa-scope-error')).toBeVisible();
    await expect(view.getByTestId('qa-scope-unavailable')).toHaveCount(0);
    await shot('4-server-gone');
    expect(writes).toEqual([]);
    expect(changes()).toEqual(['docs/features/EXPORT-NOTICE-1/feature.json']);
  }, { prepare: prepareScopeProject });
});

test('062 no build and nothing selected says to select a feature', async ({ page }) => {
  await withApp(page, '062', async ({ page, app, shot }) => {
    rmSync(join(app.root, '.compose/data/active-build.json'));
    await page.goto(app.base + '/?view=tree');
    await openScope(page);
    await expect(page.getByTestId('qa-scope-empty')).toHaveText('No active build. Select a feature to see its QA scope.');
    await shot('5-no-build');
  }, { prepare: prepareScopeProject });
});

test('062 work handed in for review names the compared commits', async ({ page }) => {
  await withApp(page, '062', async ({ page, app, shot, writes, changes }) => {
    await focus(page, app.base, 'Work RD-4');
    const view = page.getByTestId('qa-scope-view');
    await expect(view.getByTestId('qa-scope-compared')).toContainText('Filtered export, client: commit');
    await expect(view.getByTestId('qa-scope-compared')).toContainText('Filtered export, corelib: commit');
    await expect(view.getByTestId('qa-scope-unmapped')).toContainText('c.txt');
    await expect(view.getByTestId('qa-scope-unmapped')).toContainText('d.txt');
    await shot('6-compared');
    expect(writes).toEqual([]);
    expect(changes()).toEqual([]);
  }, { prepare: prepareReviewProject });
});

test('062 a sibling page of a changed page is listed as adjacent, or adjacency is said to be unknown', async ({ page }) => {
  await withApp(page, '062', async ({ page, app, shot }) => {
    // pages/exports/index.tsx sits beside the changed pages/exports/[id].tsx.
    await page.goto(app.base + '/?view=tree');
    await openScope(page);
    await expect(page.getByTestId('qa-scope-affected')).toContainText('/exports/');
    await shot('7-adjacent');
    await expect(page.getByTestId('qa-scope-adjacent')).toContainText(/\/exports(?!\/)|unavailable|unknown|not (known|checked|computed|worked out)/i);
  }, { prepare: prepareScopeProject });
});

test('062 checks configured routes and distinguishes missing data from a checked empty result', async ({ page }) => {
  await withApp(page, '062', async ({ app, writes, changes }) => {
    const file = join(app.root, 'compose.routes.yaml');
    const config = (other) => writeFileSync(file, [
      'mappings:',
      '  - pattern: "pages/exports/*"',
      '    routes: ["/exports/detail"]',
      '  - pattern: "pages/other/*"',
      '    routes: ' + JSON.stringify(other),
    ].join('\n'));
    await page.goto(app.base + '/?view=tree');
    await openScope(page);
    const adjacent = page.getByTestId('qa-scope-adjacent');
    await expect(adjacent).toContainText('Not checked.');
    const refresh = () => page.getByTestId('qa-scope-refresh').click();
    config(['/exports', '/exports/edit', '/help']);
    await refresh();
    await expect(adjacent).toContainText('Adjacent routes (2)');
    await expect(adjacent.getByRole('listitem')).toHaveText(['/exports', '/exports/edit']);
    config(['/help']);
    await refresh();
    await expect(adjacent).toContainText('Adjacent routes (0)');
    rmSync(file);
    await refresh();
    await expect(adjacent).toContainText('Not checked.');
    expect(writes).toEqual([]);
    expect(changes()).toEqual([]);
  }, { prepare: prepareScopeProject });
});

test('062 a current build record that cannot be read is not shown as no build', async ({ page }) => {
  await withApp(page, '062', async ({ page, app, shot }) => {
    writeFileSync(join(app.root, '.compose/data/active-build.json'), '{ broken\n');
    const answer = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/build/state');
    await page.goto(app.base + '/?view=tree');
    await openScope(page);
    expect((await answer).status()).toBe(503);
    await expect(page.getByTestId('qa-scope-empty')).not.toHaveText('Finding active build…');
    await shot('8-unreadable-build');
    await expect(page.getByTestId('qa-scope-empty')).not.toContainText('No active build.');
  }, { prepare: prepareScopeProject });
});
