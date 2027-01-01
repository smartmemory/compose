// V2.1 flow 105: set the display (theme, text size) and connect a phone, from the header menu. Every saved choice is
// read back from the project's settings file. The packaged page refuses to hand out a pairing code and sends the person
// to `compose remote pair`, so that advice is followed too and its address is opened by a second, emulated phone.
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { flowEnv, REPO } from '../scripts/flows/flow-env.mjs';
import { DESKTOP, PHONE, world, shot, note, watch, overflow, readJson, tree, changed, join } from '../test/helpers/v21-phone-paths.js';

const F = '105';
test.use({ channel: 'chrome', headless: true });

const focused = page => page.evaluate(() => {
  const e = document.activeElement;
  return e ? e.tagName + ' ' + (e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 40)) : null;
});
const look = page => page.evaluate(() => ({ dark: document.documentElement.classList.contains('dark'), attr: document.documentElement.getAttribute('data-theme'),
  font: getComputedStyle(document.documentElement).fontSize, bg: getComputedStyle(document.body).backgroundColor }));
const textHeight = async page => Math.round((await page.getByText('Find work').boundingBox()).height * 10) / 10;

/** `compose remote …` as typed in a terminal in the project folder, against this test server. */
function terminal(w, args, { withKey }) {
  const env = { ...flowEnv(w.sb), PORT: new URL(w.base).port, COMPOSE_VERSION_CHECK_OFFLINE: '1' };
  if (!withKey) delete env['COMPOSE_API_' + 'TOKEN'];
  const child = spawn(process.execPath, [join(REPO, 'bin/compose.js'), 'remote', ...args], { cwd: w.sb.ws, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const run = { out: '', child };
  child.stdout.on('data', b => { run.out += b; });
  child.stderr.on('data', b => { run.out += b; });
  run.done = new Promise(ok => child.once('exit', ok));
  return run;
}
const masked = out => out.replace(/code=[\w-]+/g, 'code=…').split('\n').filter(l => /[A-Za-z]{3}/.test(l)).join(' | ');

const saved = w => readJson(w.data('settings.json'), null);

async function openDisplay(page) {
  const more = page.getByTestId('header-overflow-trigger');
  await more.focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('display-menu-trigger').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('display-menu-popover')).toBeVisible();
}

test.describe('computer', () => {
  test.use(DESKTOP);

  test('theme and text size are saved for the project; pairing keeps focus and connects a phone', async ({ page, browser }) => {
    const w = await world(F, null, { phoneAccess: false });
    let phone, cli;
    try {
      const seen = watch(page);
      await page.goto(w.base + '/?view=tree');
      await expect(page.getByTestId('header-overflow-trigger')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(2000);
      const before = { look: await look(page), files: tree(w.sb.ws) };
      const height0 = await textHeight(page);
      note(F, 'before', before.look, saved(w), 'text height', height0);
      await openDisplay(page);
      await shot(page, F, '1-menu');
      await page.getByTestId('display-theme').focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await look(page)).bg).not.toBe(before.look.bg);
      await page.getByRole('button', { name: 'Increase font size' }).or(page.getByTitle('Increase font size')).first().click();
      await page.waitForTimeout(800);
      await page.getByTitle('Increase font size').click();
      await page.waitForTimeout(2000);
      const after = { look: await look(page), files: tree(w.sb.ws) };
      await shot(page, F, '2-dark-or-light-bigger');
      expect(await textHeight(page), 'the text is drawn bigger').toBeGreaterThan(height0);
      expect(saved(w).ui).toEqual({ theme: 'dark', textSize: 15 });
      note(F, 'after theme and two A+', after.look, 'file', saved(w), 'files changed', changed(before.files, after.files));
      await page.reload();
      await expect(page.getByTestId('header-overflow-trigger')).toBeVisible({ timeout: 60_000 });
      await expect.poll(async () => await look(page), { timeout: 20_000 }).toEqual(after.look);
      await shot(page, F, '3-reloaded');
      expect(await textHeight(page)).toBeGreaterThan(height0);
      note(F, 'after reload', await look(page));

      await openDisplay(page);
      await page.getByTitle('Decrease font size').click();
      await page.waitForTimeout(1500);
      note(F, 'after A-', (await look(page)).font, saved(w));
      await page.getByTitle('Reset to default size').click();
      await page.waitForTimeout(1500);
      note(F, 'after reset', (await look(page)).font, saved(w));
      await page.keyboard.press('Escape');
      note(F, 'Escape: menu count', String(await page.getByTestId('display-menu-popover').count()), 'focus', await focused(page));

      // Pairing: the dialog keeps focus, Escape gives it back to a control that still exists.
      await expect(page.getByTestId('display-menu-popover')).toHaveCount(0);
      await expect(page.getByTestId('header-overflow-panel')).toBeVisible();
      await expect(page.getByTestId('display-menu-trigger')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('display-menu-popover')).toBeVisible();
      await page.getByTestId('display-pair').focus();
      await page.keyboard.press('Enter');
      const modal = page.getByTestId('pair-device-modal');
      await expect(modal).toBeVisible();
      await expect(modal.getByTestId('pair-device-url').or(modal.getByTestId('pair-device-error'))).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      await shot(page, F, '4-pair-dialog');
      await expect(modal.getByTestId('pair-device-error')).toContainText('This browser cannot pair a phone');
      note(F, 'pair dialog', (await modal.innerText()).replace(/\n+/g, ' | ').replace(/code=[\w-]+/g, 'code=…'));
      const inside = [];
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
        inside.push(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="pair-device-modal"]')));
      }
      expect(inside, 'focus stays in the dialog').not.toContain(false);
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      note(F, 'after Escape focus', await focused(page));
      expect(await page.evaluate(() => document.activeElement?.getAttribute('data-pair-return'))).toBe('true');

      await expect(modal).toHaveCount(0);

      // The advice of the dialog, followed in a terminal that does not hold the server's key, then in one that does.
      const bare = terminal(w, ['pair'], { withKey: false });
      note(F, 'compose remote pair without the key: exit', String(await bare.done), masked(bare.out));
      cli = terminal(w, ['pair'], { withKey: true });
      await expect.poll(() => cli.out, { timeout: 20_000 }).toContain('/m/pair?code=');
      const url = cli.out.match(/https?:\/\/\S+\/m\/pair\?code=[\w%-]+/)[0];
      note(F, 'pair address host', new URL(url).host, 'test server', new URL(w.base).host);
      expect(['127.0.0.1', 'localhost']).toContain(new URL(url).hostname);
      expect(new URL(url).port).toBe(new URL(w.base).port);
      phone = await browser.newContext({ ...PHONE });
      const p = await phone.newPage();
      await p.goto(url);
      await p.getByTestId('mobile-pair-submit-btn').tap();
      await expect(p).toHaveURL(/\/m\/agents/, { timeout: 20_000 });
      await shot(p, F, '5-phone-after-pairing');
      note(F, 'compose remote pair with the key: exit', String(await cli.done), masked(cli.out));
      const list = async () => (await (await w.api('/api/auth/devices')).json()).devices;
      const device = (await list())[0];
      expect(!!device.revoked).toBe(false);
      const end = terminal(w, ['revoke', device.id], { withKey: true });
      note(F, 'compose remote revoke: exit', String(await end.done), masked(end.out).replaceAll(device.id, '<id>'));
      expect(!!(await list())[0].revoked).toBe(true);
      note(F, 'writes', seen.writes, 'errors', seen.errors);
      expect(seen.errors).toEqual([]);
    } finally { cli?.child.kill(); await phone?.close(); await w.stop(); }
  });
});

test.describe('narrow', () => {
  test.use(PHONE);

  test('the same menu and pairing dialog on a 390 px screen', async ({ page }) => {
    const w = await world(F, null, { phoneAccess: false });
    try {
      const seen = watch(page);
      await page.goto(w.base + '/?view=tree');
      await expect(page.getByTestId('header-overflow-trigger')).toBeVisible({ timeout: 60_000 });
      await page.getByTestId('header-overflow-trigger').tap();
      await page.getByTestId('display-menu-trigger').tap();
      await page.waitForTimeout(1000);
      await shot(page, F, '7-narrow-menu');
      const was = await look(page);
      await page.getByTestId('display-theme').tap();
      await expect.poll(async () => (await look(page)).bg).not.toBe(was.bg);
      await page.waitForTimeout(1500);
      note(F, 'narrow theme', await look(page), saved(w), 'overflow', await overflow(page));
      await page.getByTestId('display-pair').tap();
      const modal = page.getByTestId('pair-device-modal');
      await expect(modal.getByTestId('pair-device-error')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500);
      await shot(page, F, '8-narrow-pair');
      const box = await modal.boundingBox();
      note(F, 'narrow dialog box', box, 'overflow', await overflow(page));
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
      await modal.getByRole('button', { name: 'Close' }).tap();
      await expect(modal).toHaveCount(0);
      note(F, 'narrow after close focus', await focused(page), 'errors', seen.errors);
      expect(seen.errors).toEqual([]);
    } finally { await w.stop(); }
  });
});

test.describe('keyboard', () => {
  test.use(DESKTOP);

  test('Escape on the open Display menu gives focus back to the button that opened it', async ({ page }) => {
    const w = await world(F, null, { phoneAccess: false });
    try {
      await page.goto(w.base + '/?view=tree');
      await expect(page.getByTestId('header-overflow-trigger')).toBeVisible({ timeout: 60_000 });
      await openDisplay(page);
      await page.getByTestId('display-theme').focus();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('display-menu-popover')).toHaveCount(0);
      note(F, 'after Escape on the menu focus is', await focused(page));
      await shot(page, F, '9-after-escape');
      expect(await page.evaluate(() => document.activeElement === document.body), 'focus was dropped on the page body').toBe(false);
    } finally { await w.stop(); }
  });
});
