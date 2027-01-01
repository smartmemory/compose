// Past builds must show why a saved revision stopped, and who allowed a merge without tests.
import { expect, test } from '@playwright/test';
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { makeSandbox, startServer, stopAll } from '../scripts/flows/flow-env.mjs';
import { addFileTest, git, put } from '../test/helpers/build-work.js';
import { createWork } from '../lib/build-work/checkout.js';
import { checkpoint } from '../lib/build-work/record.js';
import { integrateBuild, keepAttempt } from '../lib/build-work/finish.js';
import { editableFlow } from './editable-flow.mjs';

const head = root => git(root, 'rev-parse', 'HEAD');

async function heldBuild({ home, ws }, failing) {
  // The server must find the same copy. Never put one under the developer's HOME.
  const previous = process.env.HOME;
  try {
    process.env.HOME = home;
    assert.equal(realpathSync(homedir()), realpathSync(home));
    git(ws, 'init', '-qb', 'main');
    git(ws, 'config', 'user.name', 'Test Project');
    git(ws, 'config', 'user.email', 'project@example.invalid');
    put(ws, '.gitignore', '.compose/data/\n');
    put(ws, 'result', 'original');
    if (failing) addFileTest(ws, 'result');
    git(ws, 'add', '-A');
    git(ws, 'commit', '-qm', 'Project');
    const work = await createWork({ project: ws, code: 'RESULT-1', mode: 'feature' });
    checkpoint(work, 'running', { flowId: 'test-flow', buildId: 'test-build' });
    put(work.root, 'result', failing ? '' : 'new result');
    const ready = { description: 'Update result', testsAttested: 'no-signal', tracksRecord: false };
    await assert.rejects(integrateBuild(work, { ready }), error => {
      assert.equal(error.code, 'BUILD_WORK_HELD', error.stack);
      assert.match(error.message, failing ? /tests failed/i : /no tests ran/i);
      keepAttempt(work, error);
      return true;
    });
    assert.equal(head(ws), work.base);
    return work;
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
}

async function open(sandbox) {
  if (process.env.COMPOSE_PACKAGED_UI !== '1') return editableFlow(sandbox);
  const service = await startServer(sandbox);
  return { base: service.base, stop: () => stopAll(service.child) };
}

for (const decision of ['person', 'project', 'failed']) {
  test('Past builds checks the receiving revision and explains the outcome: ' + decision, async ({ page }) => {
    const sb = makeSandbox('test_merge_verdict');
    let ui;
    try {
      const work = await heldBuild(sb, decision === 'failed');
      const short = work.seal.commit.slice(0, 7);
      ui = await open(sb);
      if (decision !== 'person') {
        await page.goto(ui.base + '/?view=settings');
        const rule = page.getByRole('combobox', { name: 'Tests before merge' });
        await expect(rule).toHaveValue('required', { timeout: 30000 });
        await expect(page.getByTestId('setting-delivery.tests')).toContainText(
          decision === 'failed' ? 'npm test' : 'No test command found');
        await rule.selectOption('no-tests');
        await page.getByRole('button', { name: 'Put into effect' }).click();
        await expect(page.getByText('In effect now.', { exact: true })).toBeVisible();
        await page.reload();
        await expect(rule).toHaveValue('no-tests', { timeout: 30000 });
      }
      await page.goto(ui.base + '/?view=build-history');
      const row = page.getByTestId('build-folder').filter({ hasText: 'RESULT-1' });
      const retry = row.getByRole('button', { name: 'Review merge of RESULT-1' });
      const dialog = page.getByRole('dialog');
      await expect(retry).toBeEnabled({ timeout: 30000 });
      expect(head(sb.ws)).toBe(work.base);
      if (decision === 'failed') {
        await expect(row).toContainText('Tests failed');
        await expect(row.getByRole('button', { name: /^Approve|without tests/ })).toHaveCount(0);
        await retry.click();
        await dialog.getByRole('button', { name: 'Merge reviewed copy' }).click();
        await expect(dialog.getByRole('alert')).toContainText('Tests failed', { timeout: 30000 });
        await dialog.getByRole('button', { name: 'Close' }).click();
        await expect(row.getByRole('button', { name: /^Approve|without tests/ })).toHaveCount(0);
        expect(head(sb.ws)).toBe(work.base);
        return;
      }
      await expect(row).toContainText('no tests ran');
      if (decision === 'person') {
        await row.getByRole('button', { name: 'Review merge without tests RESULT-1' }).click();
        await dialog.getByRole('button', { name: 'Approve ' + short + ' and merge without tests' }).click();
      } else {
        await retry.click();
        await dialog.getByRole('button', { name: 'Merge reviewed copy' }).click();
      }
      await expect(page.getByTestId('build-folders-said')).toContainText(decision === 'person'
        ? 'approved for this revision only' : 'allowed by the project', { timeout: 30000 });
      expect(head(sb.ws)).toBe(work.seal.commit);
      expect(git(sb.ws, 'show', 'HEAD:result')).toBe('new result');
    } finally {
      try { await ui?.stop(); } finally { sb.remove(); }
    }
  });
}
