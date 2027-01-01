// A file name can be reused after progress. Only the version saved by the
// current assignment is evidence of what its participant reported.
import { test, expect } from '@playwright/test';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { run } from './activity-project.mjs';

test('only an explicit request opens the exact progress text and changed or missing files stay unconfirmed', async ({ page }) => {
  const reads = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/file' && url.searchParams.get('path') === 'finding.md') {
      reads.push([request.method(), request.headers()['x-compose-workspace-id']]);
    }
  });
  await run(page, async ({ base, accept, progress, journal }) => {
    accept();
    progress();
    const note = join(dirname(journal), '../../..', 'finding.md');
    const saved = readFileSync(note);
    const before = readFileSync(journal);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/work-control');
    await page.goto(base + '/?view=first');
    expect(JSON.stringify(await (await response).json())).not.toContain('first review finding');
    const shortcut = page.getByRole('button', { name: '1 handoff', exact: true });
    await shortcut.click();
    const dialog = page.getByRole('dialog', { name: 'Work handoff' });
    const open = dialog.getByRole('button', { name: 'Read progress note' });
    await expect(open).toBeVisible();
    expect(reads).toEqual([]);
    await open.press('Enter');
    const text = dialog.getByRole('region', { name: 'Recorded progress' });
    await expect(text).toContainText(saved.toString());
    await expect(text).toContainText('Matches the recorded version');
    expect(reads).toEqual([['GET', 'ws']]);
    const hide = dialog.getByRole('button', { name: 'Hide progress note' });
    await hide.click();
    await expect(dialog).not.toContainText('first review finding');
    try {
      writeFileSync(note, 'Different result in a reused file');
      await open.click();
      await expect(text).toContainText('changed');
      await expect(dialog).not.toContainText('Different result');
      await expect(dialog).not.toContainText('first review finding');
      const check = text.getByRole('button', { name: 'Check again' });
      renameSync(note, note + '.away');
      try {
        await check.click();
        await expect(text).toContainText('This note is unavailable.');
        await expect(text).not.toContainText('changed');
        await expect(hide).toBeFocused();
        await expect(text).not.toContainText('Matches the recorded version');
      } finally {
        renameSync(note + '.away', note);
      }
    } finally {
      writeFileSync(note, saved);
    }
    await text.getByRole('button', { name: 'Check again' }).click();
    await expect(text).toContainText(saved.toString());
    expect(reads).toEqual(Array(4).fill(['GET', 'ws']));
    await page.keyboard.press('Escape');
    await expect(shortcut).toBeFocused();
    expect(readFileSync(journal)).toEqual(before);
  });
});
