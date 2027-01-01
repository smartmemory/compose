// History must not fetch the original text again when the saved workflow has the same engine version.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { historyWorkflow, privateText, workflowName } from '../test/helpers/history-workflow.js';
import { editableFlow } from './editable-flow.mjs';

test('a historical workflow and its actual JSON download hide private values and have no save target', async ({ page }) => {
  const sb = makeSandbox('history-workflow');
  let app;
  try {
    const run = await historyWorkflow(sb);
    const errors = [], reads = [], writes = [];
    app = await editableFlow(sb);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith('/api/stratum-ui/')) return;
      if (request.method() !== 'GET') writes.push(url.pathname);
      else if (url.pathname.endsWith('/spec') || url.pathname.includes('/specs/')) reads.push(url.pathname + url.search);
    });
    await page.goto(app.base + '/?view=stratum');
    const row = page.locator('[data-run-id="' + run.runId + '"]');
    await row.getByTitle('open this flow in the builder').click();
    await expect(page.getByTestId('builder-history')).toContainText('Private values are hidden');
    await expect(page.getByTestId('builder-save-name')).toHaveValue('');
    await expect(page.getByTestId('builder-save')).toBeDisabled();
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const text = await page.getByTestId('export-json').innerText();
    expect(text).toContain('password=[hidden]');
    expect(text).not.toContain(privateText);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download', exact: true }).click();
    const file = await download;
    expect(JSON.parse(readFileSync(await file.path(), 'utf8'))).toEqual(JSON.parse(text));
    await file.delete();
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: 'Runs', exact: true }).click();
    await page.getByRole('tab', { name: 'New pipeline', exact: true }).click();
    await expect(page.getByTestId('builder-save')).toBeDisabled();
    await expect(page.getByTestId('builder-history')).toBeVisible();
    expect(reads).toContain('/api/stratum-ui/runs/' + run.runId + '/spec');
    expect(reads).not.toContain('/api/stratum-ui/specs/' + workflowName);
    // A deliberate open is the editable document. Its bytes never came from the export.
    await page.getByTestId('builder-open').selectOption(workflowName);
    await expect(page.getByTestId('builder-status')).toHaveText('Opened ' + workflowName);
    await expect(page.getByTestId('builder-history')).toHaveCount(0);
    await expect(page.getByTestId('builder-save')).toBeEnabled();
    expect(reads.at(-1)).toBe('/api/stratum-ui/specs/' + workflowName);
    expect(run.read()).toEqual(run.original);
    expect(writes).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await app?.stop();
    sb.remove();
  }
});
