// COMP-V21 day paths 016 018 019 020 026: the packaged Day page used with mouse and keyboard
// over disposable lane stamp files (test/helpers/v21-day-paths.js). Read-only product code.
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { startDay, LONG } from '../test/helpers/v21-day-paths.js';

test.use({ channel: 'chrome', headless: true, viewport: { width: 1440, height: 900 } });
const evidence = resolve(process.env.V21_EVIDENCE || '../evidence');
const shot = async (page, name) => { mkdirSync(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, name + '.png') }); };
const id = (page, name) => page.getByTestId(name);
const head = page => id(page, 'look-head');
const block = (page, unit) => page.locator(`[data-testid=look-block][data-key*=":${unit}:"]`);
const key = (page, k) => page.locator(`[data-testid=look-block][data-key="${k}"]`);
const panel = page => id(page, 'look-panel');
const ymd = ago => new Date(Date.now() + 8 * 3600_000 - ago * 86_400_000).toISOString().slice(0, 10);
const blockKeys = page => page.locator('[data-testid=look-stage] [data-testid=look-block]').evaluateAll(els => els.map(e => e.dataset.key));

/** Tab until the focused element satisfies the selector; returns how many presses a person needed. */
async function tabTo(page, selector, limit = 120) {
  for (let n = 1; n <= limit; n++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(s => document.activeElement?.matches(s), selector)) return n;
  }
  throw new Error('not reachable by Tab: ' + selector);
}

async function onDay(page, body, options) {
  const day = await startDay(options);
  const errors = [], writes = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (!['GET', 'HEAD'].includes(r.method())) writes.push(r.method() + ' ' + new URL(r.url()).pathname); });
  const files = () => readdirSync(day.queues).sort().map(f => f + readFileSync(join(day.queues, f), 'utf8'));
  const before = files();
  try {
    await page.goto(day.base + '/?view=day');
    await expect(head(page)).toBeVisible({ timeout: 25000 });
    await body(day);
    expect(errors).toEqual([]);
    expect(files(), 'stamp files are only read').toEqual(before);
    console.log('WRITES', JSON.stringify(writes));
  } finally { day.stop(); }
}

test('016 locate a bottleneck in Flow by state, lane and project, then open and return', async ({ page }) => {
  await onDay(page, async () => {
    await expect(head(page)).toContainText('9 items · stuck 2 · moving 6 · landed 1 · open, no stamp today 2');
    const stuck = id(page, 'flow-zone-stuck');
    await expect(stuck).toContainText('held on the owner 1');
    await expect(stuck).toContainText('held / land refused 1');
    await expect(id(page, 'flow-zone-moving')).toContainText('waits on another step 3');
    await shot(page, '016-a-today');
    await id(page, 'look-lane-beta').click();
    await expect(head(page)).toContainText('2 items · stuck 0 · moving 2');
    await expect(id(page, 'flow-stuck-empty')).toBeVisible();
    await id(page, 'look-lane-alpha').click();
    await expect(head(page)).toContainText('7 items · stuck 2 · moving 4 · landed 1');
    await shot(page, '016-b-lane-alpha');
    await id(page, 'look-lane-all').click();
    await id(page, 'look-project-intake').click();
    await expect(head(page)).toContainText('2 items · stuck 0');
    await expect(page).toHaveURL(/proj=intake/);
    await id(page, 'look-project-books').click();
    await expect(head(page)).toContainText('7 items · stuck 2');
    await id(page, 'look-project-all').click();
    const owner = key(page, `alpha:U-SHARED:${ymd(0)}`);
    await owner.hover();
    await expect(id(page, 'look-tip')).toContainText('Alpha shared export');
    await expect(id(page, 'look-tip')).toContainText('lane: alpha');
    await shot(page, '016-c-tip');
    await owner.click();
    await expect(panel(page)).toContainText('lane: alpha');
    await panel(page).getByRole('button', { name: /close|✕/i }).first().click();
    await expect(panel(page)).toHaveCount(0);
    await expect(owner, 'click return').toBeFocused();
    // Keyboard only, from the top of the page.
    await page.reload();
    await expect(owner).toBeVisible();
    const presses = await tabTo(page, `[data-key="alpha:U-SHARED:${ymd(0)}"]`);
    console.log('TAB-PRESSES-to-owner-held', presses);
    await page.keyboard.press('Enter');
    await expect(panel(page)).toContainText('held on the owner');
    await shot(page, '016-d-keyboard-panel');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(owner, 'keyboard return').toBeFocused();
  });
});

test('016 missing reading: a lane that cannot be read is said, and counts become lower bounds', async ({ page }) => {
  await onDay(page, async () => {
    await expect(head(page)).toContainText('at least 9 items');
    await expect(id(page, 'look-notice-partial')).toContainText('Not every lane was read');
    await expect(id(page, 'look-notice-partial')).toContainText('gamma');
    await shot(page, '016-e-broken-lane');
    await id(page, `look-day-${ymd(1)}`).click();
    await expect(head(page)).toContainText('Partial');
  }, { extra: queues => writeFileSync(join(queues, 'gamma-units.json'), '{not json') });
});

test('018 read a full label on the Board, by mouse and keyboard, and the chosen look is saved', async ({ page }) => {
  await onDay(page, async day => {
    await id(page, 'look-btn-board').click();
    const card = block(page, 'A-LONG');
    await expect(card).toContainText(LONG);
    // Nothing of the label is cut off: no element inside the card overflows or ellipsizes it.
    const cut = await card.evaluate(el => [el, ...el.querySelectorAll('*')].filter(e => e.clientWidth &&
      (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1)).map(e => e.className));
    expect(cut).toEqual([]);
    await expect(card).toBeInViewport({ ratio: 1 });
    await shot(page, '018-a-board');
    // On disk: the look choice is the one write this screen makes.
    const settings = join(day.sb.ws, '.compose/data/settings.json');
    await expect.poll(() => existsSync(settings) && JSON.parse(readFileSync(settings)).ui?.liveWork?.look).toBe('board');
    console.log('ON-DISK', readFileSync(settings, 'utf8'));
    await page.goto(day.base + '/?view=day');
    await expect(id(page, 'look-board'), 'saved look is used on a plain open').toBeVisible();
    const presses = await tabTo(page, '[data-key^="alpha:A-LONG:"]');
    console.log('TAB-PRESSES-to-long-card', presses);
    await page.keyboard.press('Enter');
    await expect(panel(page)).toContainText(LONG);
    await shot(page, '018-b-panel');
    await page.keyboard.press('Escape');
    await expect(card).toBeFocused();
    // A narrower window must still let the person read the whole name.
    await page.setViewportSize({ width: 1080, height: 720 });
    await card.scrollIntoViewIfNeeded();
    await expect(card).toContainText(LONG);
    const narrow = await card.evaluate(el => [el, ...el.querySelectorAll('*')].filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1).length);
    expect(narrow).toBe(0);
    await shot(page, '018-c-narrow');
  });
});

test('019 one selected unit stays selected across Flow, Skyline, Board and List', async ({ page }) => {
  await onDay(page, async () => {
    const k = `alpha:U-SHARED:${ymd(0)}`;
    await key(page, k).click();
    await expect(page).toHaveURL(/unit=U-SHARED/);
    for (const look of ['sky', 'board', 'flow']) {
      await id(page, 'look-btn-' + look).click();
      await expect(key(page, k)).toHaveAttribute('aria-pressed', 'true');
      await expect(key(page, `beta:U-SHARED:${ymd(0)}`), 'the other lane is not selected').toHaveAttribute('aria-pressed', 'false');
      await expect(panel(page)).toContainText('lane: alpha');
      await expect(panel(page)).toContainText('Alpha shared export');
      await expect(page).toHaveURL(/view=day/);
      await shot(page, '019-a-' + look);
    }
    await id(page, 'look-names').click();
    const row = page.locator(`[data-testid=work-names] [data-key="${k}"]`);
    await expect(row).toHaveAttribute('aria-pressed', 'true');
    await expect(panel(page)).toContainText('lane: alpha');
    await shot(page, '019-b-list');
    await page.keyboard.press('Escape');
    await id(page, 'look-btn-board').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('look-board')).toBeVisible();
    // Reload on a unit filed in two lanes: no lane may be guessed.
    await key(page, k).click();
    await page.reload();
    await expect(head(page)).toBeVisible({ timeout: 25000 });
    await expect(page).toHaveURL(/unit=U-SHARED/);
    const record = page.getByTestId('unit-record-panel').first();
    await expect(record).toContainText('alpha');
    await expect(record).toContainText('beta');
    await shot(page, '019-c-reload');
    console.log('RELOAD-panels', await page.getByTestId('look-panel').count(), (await record.innerText()).replace(/\n+/g, ' | '));
  });
});

test('019 the panel of a unit filed in two lanes does not say it waits on nothing while it is held on the owner', async ({ page }) => {
  await onDay(page, async day => {
    await key(page, `alpha:U-SHARED:${ymd(0)}`).click();
    await expect(panel(page)).toContainText('state: held on the owner');
    await expect(id(page, 'unit-record-waits')).toBeVisible();
    await shot(page, '019-d-waits-two-lanes');
    const record = await (await page.request.get(day.base + '/api/units/U-SHARED/record')).json();
    console.log('RECORD', JSON.stringify({ step: record.step, waitsOn: record.waitsOn, filed: record.filed }));
    await expect(id(page, 'unit-record-waits')).not.toContainText('nothing recorded', { timeout: 2000 });
  });
});

test('019 the panel shows the selected lane\'s blocker and never the other lane\'s', async ({ page }) => {
  await onDay(page, async () => {
    await key(page, `beta:U-SHARED:${ymd(0)}`).click();
    await expect(id(page, 'unit-record-waits')).toContainText('in lane beta');
    await expect(id(page, 'unit-record-waits')).not.toContainText('the owner');
    await shot(page, '019-d2-waits-other-lane');
    await page.reload();
    await expect(id(page, 'unit-record-waits')).toContainText('which lane was chosen is not known');
    await shot(page, '019-d3-waits-lane-unknown');
  });
});

test('019 control: a unit filed once and held on the owner says it waits on the owner', async ({ page }) => {
  await onDay(page, async () => {
    await block(page, 'D-SOLO').first().click();
    await expect(panel(page)).toContainText('state: held on the owner');
    await expect(id(page, 'unit-record-waits')).toContainText('the owner');
    await shot(page, '019-e-waits-one-lane');
  }, { extra: queues => {
    const alpha = JSON.parse(readFileSync(join(queues, 'alpha-units.json'), 'utf8')).units;
    const held = alpha.find(u => u.id === 'U-SHARED');
    writeFileSync(join(queues, 'delta-units.json'), JSON.stringify({ units: [{ ...held, id: 'D-SOLO', title: 'Solo export held on the owner' }] }));
  } });
});

test('016 a focused project shows only its own units', async ({ page }) => {
  await onDay(page, async () => {
    for (const [project, lane, rows] of [['books', 'alpha', 7], ['intake', 'beta', 2]]) {
      await id(page, 'look-project-' + project).click();
      await expect.poll(async () => (await blockKeys(page)).length).toBe(rows);
      expect((await blockKeys(page)).filter(k => !k.startsWith(lane + ':'))).toEqual([]);
      await shot(page, '016-f-project-' + project);
    }
  });
});

test('019 the selected and the keyboard-focused block are visibly marked in Flow', async ({ page }) => {
  await onDay(page, async () => {
    const k = `alpha:U-SHARED:${ymd(0)}`, one = key(page, k);
    await expect(one).toBeVisible();
    // Pixels, not styles: a style can be set and still be clipped away.
    const pixels = async name => { await page.mouse.move(700, 600); const b = await one.boundingBox();
      return page.screenshot({ path: join(evidence, name + '.png'), clip: { x: b.x - 6, y: b.y - 6, width: b.width + 12, height: b.height + 12 } }); };
    const plain = await pixels('019-f-plain');
    await tabTo(page, `[data-key="${k}"]`);
    const focused = await pixels('019-g-focused');
    await page.keyboard.press('Enter');
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    await id(page, 'look-btn-board').click();
    await id(page, 'look-btn-flow').click();
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    const selected = await pixels('019-h-selected');
    // The page asks for a near-black outline when selected and a sky-400 ring when focused. Is either painted?
    const count = (png, match) => page.evaluate(async ([data, source]) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + data; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data, is = new Function('r', 'g', 'b', 'return ' + source);
      let n = 0; for (let i = 0; i < d.length; i += 4) if (is(d[i], d[i + 1], d[i + 2])) n++; return n;
    }, [png.toString('base64'), match]);
    const dark = await count(selected, 'r < 80 && g < 80 && b < 80'), sky = await count(focused, 'b > 180 && r < 170 && g > 140');
    console.log('OUTLINE-PIXELS', dark, 'FOCUS-RING-PIXELS', sky);
    expect.soft(dark, 'pixels of the selection outline').toBeGreaterThan(0);
    expect.soft(sky, 'pixels of the keyboard focus ring').toBeGreaterThan(0);
  });
});

test('019 control: the Board card does show its selection outline', async ({ page }) => {
  await onDay(page, async () => {
    const one = key(page, `alpha:U-SHARED:${ymd(0)}`);
    await id(page, 'look-btn-board').click();
    await one.click();
    await page.mouse.move(700, 600);
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    const css = await one.evaluate(el => ({ outline: getComputedStyle(el).outlineStyle, clip: getComputedStyle(el).clipPath }));
    console.log('BOARD-CSS', JSON.stringify(css));
    expect(css.clip).toBe('none');
    const b = await one.boundingBox();
    await page.screenshot({ path: join(evidence, '019-j-board-selected.png'), clip: { x: b.x - 6, y: b.y - 6, width: b.width + 12, height: b.height + 12 } });
  });
});

test('019 the selected block in Skyline', async ({ page }) => {
  await onDay(page, async () => {
    await id(page, 'look-btn-sky').click();
    const one = block(page, 'A-LONG').first();
    await expect(one).toBeVisible();
    const b = await one.boundingBox(), clip = { x: b.x - 8, y: b.y - 8, width: b.width + 16, height: b.height + 16 };
    await page.mouse.move(700, 600);
    const plain = await page.screenshot({ clip });
    await one.click({ force: true });
    await page.mouse.move(700, 600);
    await expect(one).toHaveAttribute('aria-pressed', 'true');
    const selected = await page.screenshot({ path: join(evidence, '019-k-sky-selected-crop.png'), clip });
    console.log('SKY box', JSON.stringify(b), 'same', selected.equals(plain));
    await shot(page, '019-l-sky-selected');
  });
});

test('000 the served page is this checkout\'s packaged build', async ({ page }) => {
  await onDay(page, async day => {
    const sha = data => createHash('sha256').update(data).digest('hex');
    const html = await (await page.request.get(day.base + '/')).body();
    expect(sha(html)).toBe(sha(readFileSync('dist/index.html')));
    const loaded = await page.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name).pathname).filter(p => p.startsWith('/assets/')));
    expect(loaded.length).toBeGreaterThan(0);
    for (const path of loaded) expect(sha(await (await page.request.get(day.base + path)).body()), path).toBe(sha(readFileSync('dist' + path)));
    console.log('PROVENANCE index', sha(html), 'assets-equal', loaded.length, loaded.filter(p => /index-|Live/i.test(p)).join(' '));
  });
});

test('020 open quiet work and the whole week', async ({ page }) => {
  await onDay(page, async () => {
    const toggle = id(page, 'look-quiet-toggle');
    await expect(toggle).toContainText('open, no stamp today (2)');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    const quiet = id(page, 'look-quiet-blocks').getByTestId('look-block');
    await expect(quiet).toHaveCount(2);
    await shot(page, '020-a-quiet');
    const one = id(page, 'look-quiet-blocks').locator('[data-key^="beta:B-QUIET1:"]');
    await one.click();
    await expect(panel(page)).toContainText('Quiet queued report');
    await expect(panel(page)).toContainText('last stamp ready');
    await page.keyboard.press('Escape');
    await expect(one).toBeFocused();
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(id(page, 'look-quiet-blocks')).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(quiet).toHaveCount(2);
    const week = id(page, 'look-day-week');
    await week.focus();
    await page.keyboard.press('Enter');
    await expect(week).toHaveAttribute('aria-pressed', 'true');
    await expect(head(page)).toContainText('22 daily rows · 15 distinct units · 5 landed this week');
    await expect(toggle).toContainText('(2)');
    await shot(page, '020-b-week');
    await page.reload();
    await expect(head(page)).toContainText('22 daily rows', { timeout: 25000 });
  });
});

test('026 compare several days', async ({ page }) => {
  await onDay(page, async () => {
    await id(page, 'look-day-week').click();
    await expect(head(page)).toContainText('22 daily rows · 15 distinct units · 5 landed this week · Today · stuck 2 · moving 6');
    const perDay = [1, 1, 1, 3, 2, 3, 9];
    for (const look of ['flow', 'sky', 'board']) {
      await id(page, 'look-btn-' + look).click();
      await expect.poll(async () => { const keys = await blockKeys(page);
        return [6, 5, 4, 3, 2, 1, 0].map(ago => keys.filter(k => k.endsWith(ymd(ago))).length); }, { message: look }).toEqual(perDay);
      await shot(page, '026-a-week-' + look);
    }
    await id(page, 'look-btn-flow').click();
    const titles = await id(page, 'look-flow').innerText();
    console.log('FLOW-WEEK', titles.replace(/\n+/g, ' | '));
    await id(page, 'look-foot').locator('summary').click();
    const rows = await page.getByRole('table', { name: 'Activity by day' }).locator('tbody tr').evaluateAll(trs => trs.map(tr => [...tr.cells].map(c => c.textContent)));
    console.log('TABLE', JSON.stringify(rows));
    // Open-without-stamps is not knowable for a past day; the page says so instead of printing 0.
    const U = 'Unknown';
    expect(rows.map(r => r.slice(1))).toEqual([['1', '1', U], ['1', '1', U], ['1', '0', U], ['3', '1', U], ['2', '0', U], ['3', '1', U], ['4', '1', '7']]);
    console.log('FOOT', (await id(page, 'look-foot').innerText()).replace(/\n+/g, ' | '));
    await id(page, 'look-foot').scrollIntoViewIfNeeded();
    await shot(page, '026-b-table');
    // Step back through days with the keyboard and compare.
    for (const [ago, n] of [[1, 3], [3, 3], [6, 1]]) {
      await id(page, `look-day-${ymd(ago)}`).focus();
      await page.keyboard.press('Enter');
      await expect(head(page)).toContainText(`${n} daily ${n === 1 ? 'row' : 'rows'}`);
      await expect(id(page, 'flow-zone-stuck')).toContainText('unknown');
      await shot(page, '026-c-day-minus-' + ago);
    }
    await expect(id(page, 'look-flow')).toContainText('not recorded');
    await id(page, `look-day-${ymd(0)}`).click();
    await expect(head(page)).toContainText('9 items · stuck 2');
  });
});
