import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const url = search => process.env.FLOW_COCKPIT_URL + '/?' + search;
const rail = page => page.locator('.ov > aside:visible');
const link = (page, name) => rail(page).getByRole('button', { name, exact: true });
const reader = page => page.locator('.rr');
const loaded = async page => expect(reader(page).locator('.net-scroll')).toBeVisible({ timeout: 30000 });

test('legacy session links, Learning loop and Fleet tools remain distinct across Back and refresh', async ({ page }) => {
  await page.goto(url('view=sessions'));
  await expect(link(page, 'Agent workspace')).toHaveAttribute('aria-current', 'location', { timeout: 30000 });
  await expect(page).toHaveURL(/pane=sessions/);
  await link(page, 'Learning loop').click();
  await expect(page.getByRole('region', { name: 'Learning loop' })).toBeVisible();
  await expect(page.getByTestId('room-name')).toHaveText('Learning loop');
  await expect(page.getByTestId('sub-tab-process')).toHaveText('Learning loop');
  await link(page, 'Fleet tools').click();
  await expect(page).toHaveURL(/pane=fleet/);
  await expect(link(page, 'Fleet tools')).toHaveAttribute('aria-current', 'page');
  await expect(link(page, 'Agent workspace')).not.toHaveAttribute('aria-current');
  await page.reload();
  await expect(page.getByTestId('room-name')).toHaveText('Fleet tools');
  await expect(page.getByTestId('sub-tab-sessions')).toHaveText('Fleet tools');
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Learning loop' })).toBeVisible();
  await link(page, 'Learning').click();
  await expect(page.getByRole('region', { name: 'Learning loop' })).toHaveCount(0);
  await expect(page.getByTestId('room-name')).toHaveText('Learning');
  await expect(page.getByTestId('sub-tab-process')).toHaveText('Learning');
});

test('a roadmap detour returns to the exact reading position and control without borrowing another tab', async ({ page, context }) => {
  await page.setViewportSize({ width: 1080, height: 480 });
  await page.goto(url('view=roadmap-map'));
  await loaded(page);
  const control = reader(page).locator('[data-rm=dependencies]');
  await control.click();
  await expect(reader(page).locator('.net-node').first()).toBeVisible();
  const origin = page.url();
  await expect(control).toHaveAttribute('aria-current', 'page');
  await control.focus();
  const scroll = await reader(page).evaluate(el => { el.scrollTop = 76; return el.scrollTop; });
  expect(scroll).toBeGreaterThan(0);
  await link(page, 'History').click();
  await expect(reader(page).locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => history.state?.reader)).toBeUndefined();
  await page.goBack();
  await expect(page).toHaveURL(origin);
  expect(await page.evaluate(() => history.state?.reader?.scroll)).toBe(scroll);
  await expect(control).toBeFocused();
  await expect.poll(() => reader(page).evaluate(el => el.scrollTop)).toBe(scroll);
  const second = await context.newPage();
  await second.goto(url('view=first&tab=capacity'));
  await expect(link(second, 'Fleet')).toHaveAttribute('aria-current', 'page', { timeout: 30000 });
  await page.goForward();
  await expect(reader(page).locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  await expect(second).toHaveURL(/tab=capacity/);
  await second.close();
});

async function zoomToSelection(page) {
  await page.setViewportSize({ width: 1000, height: 630 });
  await page.goto(url('view=roadmap-map'));
  await loaded(page);
  const map = reader(page);
  await map.locator('[data-rm=dependencies]').click();
  const canvas = map.locator('.net-scroll');
  const node = canvas.locator('.net-node').first();
  await node.press('Enter');
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  const actual = map.getByRole('button', { name: 'Actual size' });
  const zoom = map.getByRole('button', { name: 'Zoom in' });
  const visits = await page.evaluate(() => history.length);
  await actual.click();
  await zoom.click();
  await zoom.click();
  await expect(actual).toHaveText('200%');
  const origin = page.url();
  const scroll = await canvas.evaluate(el => {
    el.scrollLeft = 95;
    el.scrollTop = 77;
    return [el.scrollLeft, el.scrollTop];
  });
  expect(Math.max(...scroll)).toBeGreaterThan(0);
  expect(await page.evaluate(() => history.length)).toBe(visits);
  return { map, node, canvas, actual, origin, scroll };
}

const offsets = canvas => canvas.evaluate(el => [el.scrollLeft, el.scrollTop]);

test('Back restores zoom and pan for the selected dependency map only', async ({ page }) => {
  const { map, node, canvas, actual, origin, scroll } = await zoomToSelection(page);
  await link(page, 'History').click();
  await expect(map.locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(origin);
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);

  // A URL opened as a fresh visit carries selection but does not inherit another visit's camera.
  const separate = await page.context().newPage();
  await separate.goto(origin);
  await loaded(separate);
  await expect(reader(separate).locator('.net-node').first()).toHaveAttribute('aria-pressed', 'true');
  await expect(reader(separate).getByRole('button', { name: 'Actual size' })).not.toHaveText('200%');
  await separate.close();
});

test('map visit survives Fleet and the List switch without copying its place to the destination', async ({ page }) => {
  const { canvas, actual, origin, scroll } = await zoomToSelection(page);
  for (const dest of [link(page, 'Fleet'), page.getByTestId('sub-tab-tree')]) {
    await dest.click();
    await expect(page).not.toHaveURL(origin);
    await expect(canvas).toHaveCount(0);
    expect(await page.evaluate(() => history.state?.reader)).toBeUndefined();
    await page.goBack();
    await expect(page).toHaveURL(origin);
    await expect(actual).toHaveText('200%');
    await expect.poll(() => offsets(canvas)).toEqual(scroll);
  }
});

test('map visit survives Forward even when Back was the only way out', async ({ page }) => {
  const { canvas, node, actual, origin, scroll } = await zoomToSelection(page);
  await page.goBack();
  await expect(page).not.toHaveURL(origin);
  await expect(node).not.toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(page).toHaveURL(origin);
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
});

test('map visit uses the latest position on Reload after coming Back', async ({ page }) => {
  const { map, canvas, actual, scroll } = await zoomToSelection(page);
  await link(page, 'History').click();
  await expect(map.locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
  await actual.click();
  await expect(actual).toHaveText('100%');
  const latest = await canvas.evaluate(el => {
    el.scrollTo(10, 10);
    return [el.scrollLeft, el.scrollTop];
  });
  const old = await canvas.elementHandle();
  await map.getByRole('button', { name: 'Reload', exact: true }).click();
  await old.waitForElementState('hidden');
  await expect(actual).toHaveText('100%');
  await expect.poll(() => offsets(canvas)).toEqual(latest);
});

test('map visit from a different revision cannot override a selection on refresh', async ({ page }) => {
  const { map, canvas, actual, node, scroll } = await zoomToSelection(page);
  await link(page, 'History').click();
  await expect(map.locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
  await page.evaluate(() => {
    const entry = history.state;
    const key = JSON.parse(entry.reader.map.key);
    key[1] = 'earlier revision';
    entry.reader.map.key = JSON.stringify(key);
    history.replaceState(entry, '');
  });
  await page.reload();
  await loaded(page);
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  await expect(actual).not.toHaveText('200%');
});

test('search uses current names and keeps old entry terms', async ({ page }) => {
  await page.goto(url('view=roadmap-map'));
  await loaded(page);
  await page.getByTestId('overview-find').click();
  const palette = page.getByRole('dialog', { name: 'Compose search' });
  const input = palette.getByLabel('Search Compose');
  for (const [term, label] of [['Overview', 'Monitor'], ['Work', 'Flow'], ['Capacity', 'Fleet'], ['Delivery', 'Delivery']]) {
    await input.fill(term);
    await expect(palette.getByText(label, { exact: true })).toBeVisible();
  }
  await input.press('Enter');
  await expect(page.getByTestId('room-name')).toHaveText('Delivery');
});

test.describe('compact navigation and graph', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 760 } });

  test('five actions fit the rail, the full menu opens and type follows Display', async ({ page }) => {
    await page.goto(url('view=roadmap-map'));
    await loaded(page);
    for (const width of [320, 390, 640, 940, 941, 1280]) {
      await page.setViewportSize({ width, height: 760 });
      const operations = rail(page).getByRole('navigation', { name: 'Operations' });
      await expect(operations.getByRole('button')).toHaveCount(5);
      for (const button of await operations.getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 });
      expect(await rail(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const first = link(page, 'Monitor');
      await rail(page).evaluate(el => el.style.setProperty('--compose-font-size', '17px'));
      await expect(first).toHaveCSS('font-size', '17px');
      expect(await rail(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await rail(page).evaluate(el => el.style.removeProperty('--compose-font-size'));
      if (width > 940) {
        await page.locator('.room-frame').evaluate(el => el.style.setProperty('--compose-font-size', '17px'));
        const lines = await link(page, 'Dependencies').evaluate(button => {
          const range = document.createRange();
          range.selectNodeContents([...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE));
          return range.getClientRects().length;
        });
        expect(lines).toBe(1);
        await page.locator('.room-frame').evaluate(el => el.style.removeProperty('--compose-font-size'));
      }
    }
    await page.setViewportSize({ width: 320, height: 760 });
    await page.getByRole('button', { name: 'Navigation', exact: true }).tap();
    await page.locator('dialog[open]').getByRole('button', { name: 'History', exact: true }).tap();
    await expect(reader(page).locator('[data-rm=history]')).toHaveAttribute('aria-current', 'page');
  });

  test('a compact feature has non-color status and opens a full touch preview before selection', async ({ page }) => {
    await page.goto(url('view=roadmap-map'));
    await loaded(page);
    await reader(page).getByRole('combobox', { name: 'Roadmap view' }).selectOption({ label: 'Dependencies' });
    const card = reader(page).locator('.net-node.net-compact:not(.net-group)').first();
    await expect(card).toBeVisible();
    await expect(card.locator('strong')).not.toBeEmpty();
    await expect(card.locator('.net-status')).toContainText('Not started');
    await expect(card.locator('.net-status-mark')).toBeVisible();
    const id = (await card.getAttribute('data-rm')).slice(4);
    const before = page.url();
    await card.tap();
    const preview = page.locator('.net-preview');
    await expect(preview).toContainText(id);
    await expect(preview).toContainText('Not started');
    await expect(page).toHaveURL(before);
    await preview.getByRole('button', { name: 'Open feature' }).tap();
    await expect.poll(() => new URL(page.url()).searchParams.get('rm_item')).toBe(id);
  });
});

test('Day, the room rail and Decisions agree when the project records break and recover', async ({ page }) => {
  const dir = join(process.env.FLOW_TEST_WORKSPACE, '.compose', 'data');
  const file = join(dir, 'records.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, '{', { flag: 'wx' });
  try {
    await page.goto(url('view=day'));
    const ask = page.getByTestId('overview-nav-review');
    await expect(ask).toContainText(/Decisions unavailable/i, { timeout: 30000 });
    await expect(page.getByTestId('what-count-you')).toContainText(/Decisions unavailable/i);
    await ask.click();
    await expect(page.getByTestId('overview-decisions-unread')).toBeVisible();
    writeFileSync(file, JSON.stringify({ records: [{ id: 'test_compose_ask', kind: 'ask', title: 'Which release?', state: 'open' }] }));
    await page.goto(url('view=day'));
    await expect(ask).toContainText(/Decisions waiting\s*1/);
    await expect(page.getByTestId('what-count-you')).toContainText(/Decisions waiting\s*1/);
    await page.getByTestId('what-count-you').click();
    await expect(page.getByTestId('ask-test_compose_ask')).toBeVisible();
    await expect(page.getByTestId('overview-decisions-unread')).toHaveCount(0);
  } finally {
    unlinkSync(file);
  }
});
