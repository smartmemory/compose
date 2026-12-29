import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from '@playwright/test';
import { project, format, unit } from './decision-project.mjs';

test('reposting an open question through the queue shows one answerable request at the current version', async ({ page }) => {
  const revised = { ...format, text: 'QUESTION: Which monthly report?', options: ['Summary', 'Details'] };
  await project(page, async ({ drawer, read, records, restart }) => {
    const [original, current] = read();
    expect(original.ts).not.toBe(current.ts);
    expect(records().filter(r => r.id === format.id)).toMatchObject([
      { text: format.text, state: 'open', keys: { queue_kind: 'ask', unit: 'TEST-CHECK-1' } },
    ]);
    await expect(page.getByTestId('overview-nav-review').first()).toHaveText(/Decisions waiting\s*1$/);
    await expect(page.getByRole('region', { name: 'Tasks waiting on a decision' }).getByRole('button')).toHaveCount(1);
    await drawer.getByRole('button', { name: /Which monthly report/ }).click();
    const row = page.getByTestId('ask-test-format');
    await expect(row).toHaveCount(1);
    await expect(row).not.toContainText('Which format');
    await expect(row.getByRole('button', { name: 'CSV' })).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('askVersion')).toBe(String(current.ts));
    await row.getByRole('button', { name: 'Details' }).click();
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('button', { name: 'Return to task' }).click();
    const result = drawer.getByRole('region', { name: 'Decision outcome' });
    await expect(result).toContainText('Details');
    await restart();
    await expect(result).toContainText('Which monthly report?', { timeout: 30000 });
    await expect(result).toContainText('Details');
    await expect(result).toContainText('No other recorded questions');
    expect(read().filter(r => r.status === 'closed')).toMatchObject([
      { id: format.id, unit, ts: current.ts, text: revised.text, answer: expect.stringContaining('Details') },
    ]);
    expect(records().filter(r => r.id === format.id).map(r => r.state)).toEqual(['done']);
  }, { prepare({ add }) {
    add({ ...format, unit: 'TEST-CHECK-1' });
    add(revised);
  } });
});

test('an unreadable queue explains the pause and restores the same question on retry', async ({ page }) => {
  await project(page, async ({ drawer, queue, read }) => {
    const before = readFileSync(queue, 'utf8');
    await drawer.getByRole('button', { name: /Which format/ }).click();
    const choice = page.getByTestId('ask-test-format').getByRole('button', { name: 'PDF' });
    await expect(choice).toBeEnabled();
    appendFileSync(queue, '{unfinished\n');
    await page.getByRole('button', { name: 'Refresh data' }).click();
    const warning = page.getByTestId('overview-decisions-unread');
    await expect(choice).toBeDisabled();
    await expect(warning).toContainText('Replies are paused');
    writeFileSync(queue, before);
    await warning.getByRole('button', { name: 'Retry' }).click();
    await expect(choice).toBeEnabled();
    await expect(warning).toHaveCount(0);
    expect(read()).toHaveLength(2);
  });
});

test('a shared unit shows one question without attaching it to either attempt', async ({ page }) => {
  await project(page, async ({ read, base }) => {
    const unresolved = page.getByRole('region', { name: 'Questions without a unique task' });
    await expect(unresolved).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('region', { name: 'Tasks waiting on a decision' })).toHaveCount(0);
    const button = unresolved.getByRole('button', { name: /Which format/ });
    await expect(button).toHaveCount(1);
    await expect(button).toContainText('2 matching tasks');
    const loaded = await page.request.get(base + '/api/efforts');
    expect(loaded.ok()).toBe(true);
    const doc = await loaded.json();
    expect(doc.waiting).toHaveLength(1);
    expect(doc.waiting[0].step).toBeUndefined();
    expect(doc.waiting[0].matchCount).toBe(2);
    expect(doc.efforts.filter(e => e.kind !== 'ask' && e.state === 'you')).toHaveLength(0);
    await button.click();
    const row = page.getByTestId('ask-test-format');
    await expect(row.getByRole('heading')).toBeFocused();
    await expect(row).toContainText('2 matching tasks');
    await expect(row).toContainText('No specific attempt is linked');
    await expect(row.getByRole('button', { name: 'PDF' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Return to task' })).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('askStep')).toBe(false);
    expect(read()).toHaveLength(1);
  }, { openTask: false, prepare({ add, ops, claims, flows }) {
    const other = join(ops, 'units', 'TEST-OTHER');
    mkdirSync(other);
    writeFileSync(join(claims, 'TEST-OTHER.json'), JSON.stringify({ wave: 'TEST-OTHER', run_id: 'test-other', claims: {} }));
    writeFileSync(join(flows, 'test-other.json'), JSON.stringify({ id: 'test-other', steps: { other: { status: 'ready', attempts: [] } } }));
    writeFileSync(join(other, 'wave.stratum.yaml'), JSON.stringify({
      flows: { wave: { steps: [{ id: 'other', do: 'BUILD unit=' + unit }] } },
    }));
    add(format);
  } });
});

test('a completed wave with the same unit cannot steal a current question or invalidate the reply', async ({ page }) => {
  await project(page, async ({ drawer, read, base }) => {
    const doc = await (await page.request.get(base + '/api/efforts')).json();
    expect(doc.efforts.find(e => e.id === 'TEST-PRIOR')?.pieces[0].state).toBe('done');
    expect(doc.waiting).toMatchObject([{ step: 'TEST-WAVE#export', unit }]);
    await drawer.getByRole('button', { name: /Which format/ }).click();
    const row = page.getByTestId('ask-test-format');
    await row.getByRole('button', { name: 'PDF' }).click();
    await row.getByRole('button', { name: 'Send' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('button', { name: 'Return to task' }).click();
    const receipt = drawer.getByRole('region', { name: 'Decision outcome' });
    await expect(receipt).toContainText('Task status · Ready');
    await expect(receipt).not.toContainText('unverified');
    expect(read().filter(r => r.status === 'closed')).toHaveLength(1);
  }, { ready: true, prepare({ add, ops, claims, flows }) {
    const other = join(ops, 'units', 'TEST-PRIOR');
    mkdirSync(other);
    writeFileSync(join(claims, 'TEST-PRIOR.json'), JSON.stringify({ wave: 'TEST-PRIOR', run_id: 'test-prior', claims: {} }));
    writeFileSync(join(flows, 'test-prior.json'), JSON.stringify({ id: 'test-prior', steps: { old: { status: 'succeeded', attempts: [] } } }));
    writeFileSync(join(other, 'wave.stratum.yaml'), JSON.stringify({
      flows: { wave: { steps: [{ id: 'old', do: 'BUILD unit=' + unit }] } },
    }));
    add(format);
  } });
});
