import { cpSync, mkdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { makeSandbox } from '../scripts/flows/flow-env.mjs';
import { editableFlow } from './editable-flow.mjs';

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

test('roadmap shortcuts follow the visible screen across Graph, List, History and Back', async ({ page }) => {
  await page.goto(url('view=roadmap-map'));
  await loaded(page);
  const top = id => page.getByTestId('sub-tab-' + id);
  const inner = id => reader(page).locator('[data-rm="' + id + '"]');
  const selected = async id => {
    await expect(top(id)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('room-place').locator('[aria-selected=true]')).toHaveCount(1);
  };
  await selected('roadmap-map');
  await inner('dependencies').click();
  await selected('graph');
  await inner('list').click();
  await selected('tree');
  await top('roadmap-map').click();
  await selected('roadmap-map');

  for (const [id, tab] of [['graph', 'dependencies'], ['tree', 'list']]) {
    await top(id).click();
    await expect(inner(tab)).toHaveAttribute('aria-current', 'page');
    await selected(id);
    await inner('history').click();
    await expect(link(page, 'History')).toHaveAttribute('aria-current', 'location');
    await expect(link(page, 'Roadmap')).not.toHaveAttribute('aria-current');
    await expect(page.getByTestId('room-name')).toHaveText('History');
    await expect(page.getByTestId('room-place').getByRole('tab')).toHaveCount(0);
    const before = page.url();
    await top(id).press('Enter');
    await selected(id);
    await expect(inner(tab)).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(page).toHaveURL(before);
    await expect(page.getByTestId('room-name')).toHaveText('History');
    await expect(inner('history')).toBeFocused();
    await page.goForward();
    await selected(id);
  }
  await inner('grooming').click();
  await expect(page.getByTestId('room-name')).toHaveText('Product planning');
  await expect(link(page, 'Product planning')).toHaveAttribute('aria-current', 'location');
  await link(page, 'Roadmap').click();
  await selected('roadmap-map');
  await expect(inner('overview')).toHaveAttribute('aria-current', 'page');
});

async function zoomToSelection(page, address = url('view=roadmap-map')) {
  await page.setViewportSize({ width: 1000, height: 630 });
  await page.goto(address);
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
    // The map opens fitted, too small on a phone for a status line: zoom in to where cards carry one.
    await reader(page).getByRole('button', { name: 'Zoom in' }).tap();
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

// A visit belongs to its project and selection, even outside the in-app navigation controls.
test('Map tools and search each take one step and leave the original map in place', async ({ page }) => {
  const { map, canvas, origin, actual, scroll } = await zoomToSelection(page);
  await map.getByRole('button', { name: 'Map tools', exact: true }).click();
  await expect(page).toHaveURL(/rmTools=map/);
  expect(await page.evaluate(() => history.state?.reader)).toBeUndefined();
  await page.goBack();
  await expect(page).toHaveURL(origin);
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
  await page.getByTestId('overview-find').click();
  const palette = page.getByRole('dialog', { name: 'Compose search' });
  await palette.getByLabel('Search Compose').fill('FLOW-1');
  await palette.getByRole('button', { name: /FLOW-1.*feature/i }).first().click({ timeout: 8000 });
  await expect(page).toHaveURL(/node=feature/);
  expect(await page.evaluate(() => history.state?.reader)).toBeUndefined();
  await page.goBack();
  await expect(page).toHaveURL(origin);
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
});

test('browser refresh and Forward use the latest map position for that visit', async ({ page }) => {
  const { canvas, origin, actual, scroll } = await zoomToSelection(page);
  await page.goBack();
  await expect(page).not.toHaveURL(origin);
  await page.reload();
  await loaded(page);
  await page.goForward();
  await expect(page).toHaveURL(origin);
  await expect(actual).toHaveText('200%');
  await expect.poll(() => offsets(canvas)).toEqual(scroll);
  await actual.click();
  await expect(actual).toHaveText('100%');
  const latest = await canvas.evaluate(el => {
    el.scrollTo(10, 10);
    return [el.scrollLeft, el.scrollTop];
  });
  await page.reload();
  await expect(actual).toHaveText('100%');
  await expect.poll(() => offsets(canvas)).toEqual(latest);
});

test('a link for another project keeps the requested record until explicit recovery', async ({ page }) => {
  const { origin } = await zoomToSelection(page);
  const wanted = new URL(origin).searchParams.get('rm_item');
  const wrong = new URL(origin);
  wrong.searchParams.set('rm', 'test_not_an_open_project');
  await page.goto(wrong.href);
  const warning = page.getByRole('alert').filter({ hasText: 'another project' });
  await expect(warning).toContainText(wanted, { timeout: 15000 });
  await expect(page.locator('.net-node[aria-pressed=true]')).toHaveCount(0);
  await warning.getByRole('button', { name: 'Open original project' }).click();
  await expect(page.getByTestId('switch-refused')).toBeVisible();
  await expect(warning).toContainText(wanted);
  await warning.getByRole('button', { name: 'Stay in this project' }).click();
  await expect(warning).toHaveCount(0);
  await loaded(page);
  expect(new URL(page.url()).searchParams.has('rm_item')).toBe(false);
});

for (const room of ['Settings', 'Review']) {
  test(room + ' keeps its reading position after the first trip to Fleet', async ({ page }) => {
    await page.setViewportSize({ width: 1110, height: 360 });
    await page.goto(url('view=roadmap-map'));
    await loaded(page);
    await link(page, room).click();
    await expect(page.getByTestId('room-name')).toHaveText(room);
    const body = page.locator('.room-content');
    const position = (move) => body.evaluate((root, set) => {
      const candidates = [root, ...root.querySelectorAll('*')].filter(el =>
        el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 36 && /scroll|auto/.test(getComputedStyle(el).overflowY));
      const scroller = candidates.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!scroller) return -1;
      if (set) scroller.scrollTop = 31;
      return scroller.scrollTop;
    }, move);
    await expect.poll(() => position(true)).toBe(31);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const prior = page.url();
    await link(page, 'Fleet').click();
    await expect(link(page, 'Fleet')).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(page).toHaveURL(prior);
    await expect.poll(() => position(false)).toBe(31);
  });
}

test('Back from Fleet offers the original workspace even with identical feature codes', async ({ page }) => {
  const sandbox = makeSandbox('test_compose_navigation');
  const first = realpathSync(sandbox.ws);
  const second = join(first, '..', 'test_compose_second');
  let ui;
  try {
    for (const root of [first, second]) {
      mkdirSync(join(root, '.compose'), { recursive: true });
      if (root !== first) cpSync(join(first, '.compose/compose.json'), join(root, '.compose/compose.json'));
      for (const path of ['.compose/roadmap-portfolio.json', 'client/docs', 'workspace/docs', 'engine/docs']) {
        cpSync(join(process.env.FLOW_TEST_WORKSPACE, path), join(root, path), { recursive: true });
      }
    }
    writeFileSync(join(second, 'engine/docs/features/FLOW-1/feature.json'), JSON.stringify({
      code: 'FLOW-1', description: 'Unrelated second project', level: 'feature', status: 'PLANNED',
    }));
    ui = await editableFlow(sandbox);
    const { origin, actual, canvas, scroll, node } = await zoomToSelection(page, ui.base + '/?view=roadmap-map');
    const id = new URL(origin).searchParams.get('rm_item');
    const switcher = page.locator('[data-testid=project-btn]:visible').first();
    await link(page, 'Fleet').click();
    await expect(link(page, 'Fleet')).toHaveAttribute('aria-current', 'page');
    await switcher.click();
    const input = page.getByTestId('project-input');
    await input.fill(second);
    const switching = page.waitForResponse(r => r.url().endsWith('/api/project/switch') && r.request().method() === 'POST', { timeout: 8000 });
    await input.press('Enter');
    const result = await switching;
    expect(await result.json()).toMatchObject({ ok: true, targetRoot: second });
    await expect(switcher).toHaveAttribute('title', second, { timeout: 20000 });
    await page.goBack();
    const warning = page.getByRole('alert').filter({ hasText: 'another project' });
    await expect(warning).toContainText(id);
    await expect(page.getByText('Unrelated second project')).toHaveCount(0);
    await page.goForward();
    await expect(link(page, 'Fleet')).toHaveAttribute('aria-current', 'page');
    await expect(switcher).toHaveAttribute('title', second);
    await page.goBack();
    await warning.getByRole('button', { name: 'Open original project' }).click();
    await expect(switcher).toHaveAttribute('title', first, { timeout: 20000 });
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    await expect(actual).toHaveText('200%');
    await expect.poll(() => offsets(canvas)).toEqual(scroll);
    expect(new URL(page.url()).searchParams.get('rm_item')).toBe(id);
  } finally {
    ui?.stop();
    sandbox.remove();
  }
});

test('Decisions keeps its header controls in reach when the rail or alert text changes width', async ({ page }) => {
  await page.goto(url('view=first&tab=review'));
  const header = page.getByTestId('overview-stamp').locator('..');
  await expect(header.getByTestId('notify-chip')).toBeVisible({ timeout: 30000 });
  const more = header.getByTestId('header-overflow-trigger');
  for (const width of [320, 621, 800, 850, 940, 941, 1040, 1280]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(more).toBeInViewport({ ratio: 1 });
    await expect(header.getByTestId('overview-find')).toBeInViewport({ ratio: 1 });
    await expect(header.getByTestId('header-status')).toBeInViewport({ ratio: 1 });
    await expect(header.getByTestId('notify-chip')).toBeInViewport({ ratio: 1 });
    expect(await header.evaluate(h => h.scrollWidth <= h.clientWidth + 1)).toBe(true);
  }
  await more.click();
  await expect(page.getByTestId('header-overflow-panel')).toBeVisible();
});
