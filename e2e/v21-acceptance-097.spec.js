import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { gitSync } from '../test/helpers/git-sandbox.js';
import { editableFlow } from './editable-flow.mjs';

const shots = process.env.SHOTS;
const shot = async (page, name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, name + '.png') }); } };
function tree(root, dir = root, out = {}) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) tree(root, p, out);
    else if (e.isFile()) out[relative(root, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
  }
  return out;
}

// V2.1 flow 097: Launch from the header (fix, new feature, resume) up to the confirmation. Confirm is never pressed: it starts a real agent.
test('fix, new feature and resume show a separate confirmation and Cancel starts nothing', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-097');
  let app;
  try {
    const git = (...args) => gitSync(sb.ws, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]);
    mkdirSync(join(sb.ws, 'docs/bugs/BUG-EXPORT'), { recursive: true });
    writeFileSync(join(sb.ws, 'docs/bugs/BUG-EXPORT/description.md'), '# BUG-EXPORT: balances export is empty\n\nThe file has a header only.\n');
    writeFileSync(join(sb.ws, '.gitignore'), '.compose/data/\n');
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'seed');
    const data = join(sb.ws, '.compose/data');
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, 'active-build.json'), JSON.stringify({ featureCode: 'BUG-CUT', mode: 'bug', flowId: 'flow-cut-1', status: 'running', pid: 999999, startedAt: new Date().toISOString(), steps: [] }));
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    const starts = [];
    page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/build/')) starts.push(r.url()); });
    await page.goto(app.base + '/?view=first&tab=work');
    await expect(page.getByRole('heading', { name: 'Flow' }).first()).toBeVisible({ timeout: 30000 });
    const openLaunch = async () => {
      if (!await page.getByTestId('launch-popover-toggle').isVisible()) await page.getByTestId('header-overflow-trigger').click();
      await page.getByTestId('launch-popover-toggle').click();
    };
    await openLaunch();
    const pop = page.getByTestId('launch-popover');
    await expect(pop).toBeVisible();
    await page.waitForTimeout(2000);
    await shot(page, '1-popover');
    console.log('POPOVER ' + await pop.innerText());
    const before = tree(sb.ws);
    const dialog = page.getByRole('dialog').filter({ hasText: '?' }).filter({ has: page.getByTestId('build-review-body') });
    const submit = page.getByTestId('launch-submit');

    await expect(submit).toBeDisabled();
    await page.getByTestId('launch-bugcode-input').pressSequentially('BUG-EXPORT');
    await page.getByTestId('launch-description').pressSequentially('Export writes only the header row');
    await submit.click();
    await page.waitForTimeout(3000);
    await shot(page, '2-fix-confirm');
    console.log('FIX ' + await dialog.innerText());
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await shot(page, '3-after-cancel');
    console.log('AFTER CANCEL popover=' + await pop.count());
    if (!await pop.count()) await openLaunch();

    const looks = () => page.evaluate(() => ['fix', 'new', 'resume'].map(m => {
      const b = document.querySelector('[data-testid="launch-mode-' + m + '"]');
      const s = getComputedStyle(b);
      return [m, b.getAttribute('aria-checked'), s.borderTopWidth, s.borderTopStyle, s.borderTopColor, s.backgroundColor, s.color, s.outlineStyle, s.fontWeight].join(' | ');
    }));
    console.log('LOOKS ' + JSON.stringify(await looks()));
    await page.mouse.move(0, 0);
    await pop.screenshot({ path: join(shots, '3b-modes.png') });

    // A code nobody filed, sent with the Enter key.
    await page.getByTestId('launch-bugcode-input').fill('BUG-NONE');
    await page.getByTestId('launch-bugcode-input').press('Enter');
    await page.waitForTimeout(3000);
    await shot(page, '3c-unknown-code');
    console.log('UNKNOWN ' + await dialog.innerText());
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    if (!await pop.count()) await openLaunch();

    await page.getByTestId('launch-mode-new').click();
    await expect(submit).toBeDisabled();
    await page.getByTestId('launch-intent-input').pressSequentially('Let accountants export balances as CSV');
    await submit.click();
    await page.waitForTimeout(2000);
    await shot(page, '4-new-confirm');
    console.log('NEW ' + await dialog.innerText());
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    console.log('AFTER ESC popover=' + await pop.count());
    if (!await pop.count()) await openLaunch();

    await page.getByTestId('launch-mode-resume').click();
    console.log('RESUME ' + await page.getByTestId('launch-resume-target').innerText());
    await shot(page, '5-resume');
    await submit.click();
    await page.waitForTimeout(3000);
    await shot(page, '6-resume-confirm');
    console.log('RESUMEDLG ' + await dialog.innerText());
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);

    expect(starts).toEqual([]);
    const after = tree(sb.ws);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]);
    console.log('CHANGED ' + JSON.stringify(changed));
  } finally { await app?.stop(); sb.remove(); }
});
test('the chosen lifecycle is visibly marked', async ({ page }) => {
  test.skip(process.env.COMPOSE_PACKAGED_UI !== '1', 'needs the built page');
  const sb = makeSandbox('test-v21-097b');
  let app;
  try {
    app = await editableFlow(sb);
    page.setDefaultTimeout(10000);
    await page.goto(app.base + '/?view=first&tab=work');
    await expect(page.getByRole('heading', { name: 'Flow' }).first()).toBeVisible({ timeout: 30000 });
    await page.getByTestId('header-overflow-trigger').click();
    await page.getByTestId('launch-popover-toggle').click();
    await expect(page.getByTestId('launch-mode-fix')).toHaveAttribute('aria-checked', 'true');
    await page.mouse.move(0, 0);
    await page.getByTestId('launch-popover').screenshot({ path: join(shots, '7-fault-fix-chosen.png') });
    const look = mode => page.getByTestId('launch-mode-' + mode).evaluate(b => {
      const s = getComputedStyle(b);
      return [s.borderTopWidth, s.borderTopColor, s.backgroundColor, s.color, s.fontWeight, s.textDecorationLine, s.boxShadow].join(' | ');
    });
    expect(await look('fix')).not.toBe(await look('new'));
    // Every field of the form has an outline the reader can see.
    const outline = testId => page.getByTestId(testId).evaluate(f => {
      const s = getComputedStyle(f);
      return [s.borderTopStyle, parseFloat(s.borderTopWidth) > 0, s.borderTopColor !== 'rgba(0, 0, 0, 0)'];
    });
    for (const field of ['launch-bugcode-input', 'launch-description']) expect([field, ...await outline(field)]).toEqual([field, 'solid', true, true]);
    await page.getByTestId('launch-mode-new').click();
    expect(await outline('launch-intent-input')).toEqual(['solid', true, true]);
    expect(await look('new')).not.toBe(await look('fix'));
  } finally { await app?.stop(); sb.remove(); }
});
