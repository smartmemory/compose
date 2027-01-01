// v21 workflows 022 (who is on what in a lane), 023 (consumption from Day) and 028 (spend by hour) on the
// packaged Day and Usage pages, over a disposable lane and disposable seat and spend readers.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, expect } from '@playwright/test';
import { laneOps } from '../test/helpers/v21-monitor-paths-lanes.js';
import { fleetTools } from '../test/helpers/v21-monitor-paths-fleet.js';
import { spendTools } from '../test/helpers/v21-monitor-paths-spend.js';
import { serve, watch, proveServed } from '../test/helpers/v21-monitor-paths-server.js';

const shot = (page, name) => page.screenshot({ path: resolve('../shots', name + '.png') });
let app;
test.beforeAll(async () => {
  app = await serve('mp-day', sb => ({ env: { ...fleetTools(sb).env, ...laneOps(sb).env, ...spendTools(sb).env } }));
});
test.afterAll(async () => { await app?.stop(); });

test('served page is this commit', async () => { console.log('SERVED', JSON.stringify(await proveServed(app.base))); });

test('022 a waiting lane names the item and wait; drawer and page list the waiting units', async ({ page }) => {
  const seen = watch(page);
  await page.setViewportSize({ width: 1440, height: 1100 });
  page.setDefaultTimeout(20_000);
  await page.goto(app.base + '/?view=day');
  const row = page.getByTestId('lane-alpha');
  await page.waitForTimeout(2500);
  await shot(page, '022-day');
  await page.getByRole('button', { name: 'Lanes timeline' }).or(page.getByRole('tab', { name: 'Lanes timeline' })).first().click();
  await expect(row).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '022-lanes');
  await row.click();
  const drawer = page.getByTestId('lane-drawer');
  await expect(drawer).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, '022-drawer');
  console.log('022 drawer:', await drawer.innerText());
  await expect(page.getByTestId('drawer-now')).toContainText('WAITING');
  await expect(page.getByTestId('drawer-now')).toContainText('Send the invoice export');
  await expect(page.getByTestId('drawer-now')).toContainText(/review 5h/);
  await expect(page.getByTestId('drawer-next')).toContainText('Index the archive');
  await expect(page.getByTestId('drawer-next')).toContainText('Dark theme for reports');
  await expect(page.getByTestId('drawer-next')).toContainText('and 1 more');
  await expect(page.getByTestId('drawer-landed')).toContainText('Fix the sign-in notice');
  await page.getByTestId('lane-open-page').click();
  const full = page.getByTestId('lane-page');
  await expect(full.getByRole('heading', { name: 'Who is on what in alpha?' })).toBeVisible();
  await page.waitForTimeout(1500);
  await shot(page, '022-page');
  console.log('022 page:', await full.innerText());
  await expect(full.getByTestId('lane-next')).toContainText('Index the archive');
  await expect(full.getByTestId('lane-next')).toContainText('Dark theme for reports');
  await expect(full.getByTestId('lane-next')).toContainText('and 1 more');
  await page.getByTestId('lane-page-back').click();
  await expect(full).toHaveCount(0);
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  expect(seen).toEqual({ writes: [], faults: [] });
});

const openDay = async page => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  page.setDefaultTimeout(20_000);
  await page.goto(app.base + '/?view=day');
  await expect(page.getByTestId('cost-meter-seat-seat1')).toBeVisible();
};
const pad = n => String(n).padStart(2, '0');

test('023 Day seat card says what the seat used and steps to Usage', async ({ page }) => {
  const seen = watch(page);
  await openDay(page);
  const card = page.getByTestId('meter-popover');
  await page.getByTestId('cost-meter-seat-seat1').click();
  await expect(card).toBeVisible();
  await shot(page, '023-seat-card');
  console.log('023 seat card:', await card.innerText());
  await expect(card).toContainText('5h used');
  await expect(card).toContainText('100%');
  await expect(card).toContainText('60%');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);

  await page.getByTestId('cost-meter-seat-seat1').click();
  await page.getByTestId('meter-popover-link').click();
  const from = page.getByRole('complementary', { name: 'From Day' });
  await expect(from).toBeVisible();
  await expect(from).toContainText('100%');
  await expect(page.getByTestId('usage-seat-seat1')).toBeVisible();
  await page.waitForTimeout(600);
  await shot(page, '023-usage-from-seat');
  console.log('023 from day:', await from.innerText(), '| seat row:', await page.getByTestId('usage-seat-seat1').innerText());
  expect(seen).toEqual({ writes: [], faults: [] });
});

// 023, the hourly bars. contracts/usage-hourly.schema.json: "running = not over, or over for less than 10 minutes
// (late records still arrive). not_recorded = the source has nothing for this hour, which is not $0." The card draws
// one bar for each hour that is not running, then an empty "now" slot. Each case sets the clock of the server and of
// the page, so its expectation does not move with the time of the run. The stand-in spend_attr prints 1 + hour
// dollars for every hour that ended, and nothing for 03:00.
const CLOCK = pathToFileURL(resolve('test/helpers/v21-monitor-paths-clock.js')).href;
const todayAt = text => { const d = new Date(); d.setHours(...text.split(':').map(Number), 0, 0); return d.getTime(); };
const bar = h => (h === 3 ? 'No recorded spend' : pad(h) + ':00 $' + (h < 9 ? (h + 1).toFixed(2) : h + 1));
const OPEN = 'this hour, still open';
const row = h => pad(h) + ':00 to ' + pad((h + 1) % 24) + ':00';

// bars: how many hours have a bar. running: the hours the route still counts. table: [hour, state, amount].
const CASES = [
  { at: '00:05', title: 'just after midnight no hour has ended', bars: 0, running: [0] },
  { at: '00:15', title: 'past ten after midnight the first hour is still open', bars: 0, running: [0] },
  { at: '01:05', title: 'the first hour ended under ten minutes ago', bars: 0, running: [0, 1] },
  { at: '01:15', title: 'the first hour is closed', bars: 1, running: [1], peak: 'peak $1.00 at 00:00',
    table: [[0, 'Complete', '$1.00'], [1, 'Still counting', 'Not yet']] },
  { at: '04:05', title: 'before ten past, 03:00 is still counting and is not yet missing', bars: 3, running: [3, 4], peak: 'peak $3.00 at 02:00',
    table: [[2, 'Complete', '$3.00'], [3, 'Still counting', 'Not yet'], [4, 'Still counting', 'Not yet']] },
  { at: '04:15', title: 'after ten past, 03:00 is not recorded and its amount unknown', bars: 4, running: [4], peak: 'peak $3.00 at 02:00',
    table: [[3, 'Not recorded', 'Unknown'], [4, 'Still counting', 'Not yet']] },
  { at: '15:05', title: 'before ten past, the hour that just ended has no bar', bars: 14, running: [14, 15], peak: 'peak $14 at 13:00',
    table: [[3, 'Not recorded', 'Unknown'], [14, 'Still counting', '$15.00'], [15, 'Still counting', 'Not yet']] },
  { at: '15:15', title: 'after ten past, the hour that ended has its bar', bars: 15, running: [15], peak: 'peak $15 at 14:00',
    table: [[3, 'Not recorded', 'Unknown'], [14, 'Complete', '$15.00'], [15, 'Still counting', 'Not yet']] },
  { at: '23:55', title: 'before midnight every earlier hour is closed', bars: 23, running: [23], peak: 'peak $23 at 22:00',
    table: [[22, 'Complete', '$23.00'], [23, 'Still counting', 'Not yet']] },
];

for (const c of CASES) {
  test(`023 hourly bars at ${c.at}: ${c.title}`, async ({ page }) => {
    const at = todayAt(c.at);
    const own = await serve('mp-clock', sb => ({ env: { ...fleetTools(sb).env, ...laneOps(sb).env, ...spendTools(sb).env,
      NODE_OPTIONS: '--import=' + CLOCK, MP_CLOCK_AT: String(at) } }));
    try {
      const seen = watch(page);
      await page.clock.setFixedTime(at);
      await page.setViewportSize({ width: 1440, height: 1100 });
      page.setDefaultTimeout(20_000);

      // The route: the clock is the one set here, and each listed hour has the contract's state.
      const body = await (await page.request.get(own.base + '/api/usage/hourly')).json();
      expect(Math.abs(Date.parse(body.generated_at) - at)).toBeLessThan(60_000);
      const now = Number(c.at.slice(0, 2));
      expect(body.hourly.value.buckets.map(b => [b.start.slice(11, 16), b.state])).toEqual(Array.from({ length: now + 1 },
        (_, h) => [pad(h) + ':00', c.running.includes(h) ? 'running' : h === 3 ? 'not_recorded' : 'complete']));

      await page.goto(own.base + '/?view=day');
      await page.getByRole('button', { name: 'Where the money stands' }).click();
      const card = page.getByTestId('meter-popover');
      const bars = card.getByTestId('meter-popover-bars');
      if (!c.bars) {
        await expect(card).toContainText('no hour of today is complete yet');
        await expect(bars).toHaveCount(0);
        await expect(card.getByText('Every hour of today')).toHaveCount(0);
      } else {
        await expect(bars).toBeVisible();
        const titles = await bars.locator('[title]').evaluateAll(all => all.map(e => e.title));
        expect(titles).toEqual([...Array.from({ length: c.bars }, (_, h) => bar(h)), OPEN]);
        await expect(card).toContainText(c.peak);
        await card.getByText('Every hour of today').click();
        const table = card.getByRole('table', { name: 'Spend by hour' });
        for (const [h, state, amount] of c.table) {
          const line = table.getByRole('row').filter({ hasText: row(h) });
          await expect(line).toContainText(state);
          await expect(line).toContainText(amount);
        }
      }
      await shot(page, '023-clock-' + c.at.replace(':', ''));
      expect(seen).toEqual({ writes: [], faults: [] });
    } finally { await own.stop(); }
  });
}

test('028 Usage from Day lists each hour with from, to and state, marks the missing one and splits an hour', async ({ page }) => {
  const seen = watch(page);
  await openDay(page);
  const card = page.getByTestId('meter-popover');
  await page.getByRole('button', { name: 'Where the money stands' }).click();
  const bars = card.getByTestId('meter-popover-bars');
  await expect(bars).toBeVisible();
  await bars.locator('[title]').last().hover();
  await page.waitForTimeout(700);
  await shot(page, '028-hover');
  console.log('028 hovered title:', await bars.locator('[title]').last().getAttribute('title'));
  await page.getByTestId('meter-popover-link').click();
  const panel = page.getByTestId('usage-fleet-hours');
  await expect(panel).toBeVisible();
  const table = panel.getByRole('table', { name: 'Spend by hour' });
  await expect(table).toBeVisible();
  const hour = new Date().getHours();
  const rows = (await table.locator('tbody tr').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
  console.log('028 rows:', JSON.stringify(rows), await panel.innerText().then(t => t.split('\n')[1]));
  expect(rows.length).toBe(hour + 1);
  for (let h = 0; h <= hour; h++) expect(rows[h]).toContain(pad(h) + ':00 to ' + pad((h + 1) % 24) + ':00');
  expect(rows[3]).toMatch(/Not recorded.*Unknown/);
  expect(rows[2]).toMatch(/Complete.*\$3\.00/);
  expect(rows[hour]).toMatch(/Still counting.*Not yet/);
  await table.getByRole('button', { name: '2 calls, 02:00 to 03:00' }).click();
  await expect(table).toContainText('lane-a');
  await expect(table).toContainText('$2.75');
  await expect(table).toContainText('fixture-opus');
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await shot(page, '028-usage-hours');
  console.log('028 opened:', await table.innerText());
  expect(seen).toEqual({ writes: [], faults: [] });
});
