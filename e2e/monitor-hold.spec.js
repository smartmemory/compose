// Monitor reads one reason on demand. Only Decisions can record the chosen answer.
import { test, expect } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { project, format, date, unit } from './decision-project.mjs';

const queue = (ops, lane, reason) => {
  const path = join(ops, 'queues', lane + '-units.json');
  const row = { state: 'held', title: 'Export account balances', product: 'Ledger', project: 'Reports',
    dispatched_at: new Date(Date.now() - 150000), held_at: new Date(Date.now() - 88000), held_reason: reason };
  writeFileSync(path, JSON.stringify({ units: { [unit]: row } }));
  return path;
};

test('open one queue hold, answer a specific question and verify what is still waiting', async ({ page }) => {
  let file;
  const reads = [];
  page.on('request', req => {
    if (new URL(req.url()).pathname === '/api/units/' + unit + '/record') reads.push(req.method());
  });
  await project(page, async ({ read, drawer }) => {
    const source = readFileSync(file, 'utf8');
    const area = page.getByRole('region', { name: 'Project activity' });
    const held = area.getByRole('button', { name: '1 held' });
    await expect(held).toBeVisible({ timeout: 30000 });
    expect(reads).toEqual([]);
    await area.getByLabel('Monitor period').selectOption('7');
    await held.click();
    const evidence = page.getByRole('dialog', { name: 'Monitor evidence' });
    await expect(evidence).toContainText('Wait for an export format and cutoff date.');
    await expect(evidence).toContainText('Workflow attempt 2');
    expect(reads).toEqual(['GET']);
    expect(read()).toHaveLength(2);
    await evidence.getByRole('button', { name: /Which format/ }).click();
    const question = page.getByTestId('ask-test-format');
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'PDF' }).click();
    expect(read()).toHaveLength(2);
    // Delay the actual request, never replace the local writer or its response.
    const gate = Promise.withResolvers();
    await page.route('**/api/fleet/owner-answer', async route => {
      await gate.promise;
      await route.continue();
    });
    const receipt = drawer.getByRole('region', { name: 'Decision outcome' });
    try {
      await question.getByRole('button', { name: 'Send' }).click();
      await page.getByRole('button', { name: 'Return to task' }).click();
      await expect(receipt).toContainText('Sending your answer');
      expect(read()).toHaveLength(2);
    } finally { gate.resolve(); }
    await expect(receipt).toContainText('PDF');
    await expect(receipt).toContainText('1 other question still waiting');
    await expect(receipt).toContainText('Task status · Held');
    await expect(drawer).toContainText('Attempt 2');
    expect(new URL(page.url()).searchParams.get('monitorDays')).toBe('7');
    expect(read().filter(row => row.status === 'closed')).toMatchObject([{ unit, id: format.id }]);
    expect(readFileSync(file, 'utf8')).toBe(source);
  }, { openTask: false, prepare({ add, ops }) {
    add(date);
    add(format);
    file = queue(ops, 'exports', 'Wait for an export format and cutoff date.');
  } });
});

test('a hold shared by two lanes cannot borrow an answer or explanation from either', async ({ page }) => {
  await project(page, async ({ read }) => {
    const area = page.getByRole('region', { name: 'Project activity' });
    const hold = area.getByRole('button', { name: '2 held' });
    await expect(hold).toBeVisible({ timeout: 30000 });
    await hold.click();
    const evidence = page.getByRole('dialog', { name: 'Monitor evidence' });
    await evidence.locator('.pm-row').first().click();
    await expect(evidence).toContainText('more than one lane');
    await expect(evidence).not.toContainText('Only for');
    await expect(evidence.getByRole('button', { name: /Which format|Open task/ })).toHaveCount(0);
    expect(read()).toHaveLength(1);
  }, { openTask: false, prepare({ add, ops }) {
    add(format);
    queue(ops, 'exports', 'Only for the export lane');
    queue(ops, 'test', 'Only for the test lane');
  } });
});
