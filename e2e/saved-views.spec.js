// R01. Two independent tabs use the same running Compose service.
import { expect, test } from '@playwright/test';

const link = view => process.env.FLOW_COCKPIT_URL + '/?view=' + view;
const button = (root, name) => root.getByRole('button', { name, exact: true });
const search = page => page.getByLabel('Search build history');
const status = page => page.getByLabel('Build status');
const drawer = async page => {
  await page.getByTestId('saved-views-open').click({ timeout: 30000 });
  const panel = page.getByTestId('saved-views');
  await expect(panel).toBeVisible();
  return panel;
};
const filter = async (page, query, state) => {
  await search(page).fill(query);
  await status(page).selectOption(state);
};
async function save(page, name) {
  const panel = await drawer(page);
  await panel.getByLabel('Save this view').fill(name);
  await button(panel, 'Save view').click();
  await expect(panel.getByRole('status')).toContainText(name);
  await button(panel, 'Close').click();
}
async function reopen(page, name, query, state) {
  const panel = await drawer(page);
  await panel.locator('.saved-view').filter({ hasText: name }).click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/view=build-history/);
  await expect(search(page)).toHaveValue(query);
  await expect(status(page)).toHaveValue(state);
}

test('update one named view, reload and reopen both without sharing changes with another tab', async ({ page, context }) => {
  await page.goto(link('build-history'));
  await filter(page, 'payment', 'failed');
  await save(page, 'Payments');
  await filter(page, 'overseas', 'complete');
  await save(page, 'Shipping');
  await filter(page, 'refund', 'review');
  const panel = await drawer(page);
  const update = button(panel, 'Update Payments');
  await update.press('Enter');
  await expect(button(panel, 'Cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(update).toBeFocused();
  await update.press('Enter');
  await button(panel, 'Confirm update').click();
  await expect(panel.getByRole('status')).toContainText('Payments');
  await expect(update).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('saved-views-open')).toBeFocused();
  const other = await context.newPage();
  try {
    await other.goto(link('build-history'));
    const empty = await drawer(other);
    await expect(empty.getByText('No saved views yet.')).toBeVisible();
    await button(empty, 'Close').click();
    await filter(other, 'separate', 'interrupted');
    await save(other, 'Payments');
    await page.goto(link('sessions'));
    await page.reload();
    await reopen(page, 'Shipping', 'overseas', 'complete');
    await reopen(page, 'Payments', 'refund', 'review');
    await other.reload();
    await reopen(other, 'Payments', 'separate', 'interrupted');
  } finally { await other.close(); }
});

test.describe('small touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 640 } });
  test('long names fit and cancel keeps the previous filters', async ({ page }, info) => {
    const name = 'Shipping and delivery for ' + 'Project'.repeat(10);
    await page.goto(link('build-history'));
    await filter(page, 'ship', 'complete');
    await save(page, name);
    await filter(page, 'cancel this', 'failed');
    const panel = await drawer(page);
    await button(panel, 'Update ' + name).tap();
    await expect(button(panel, 'Confirm update')).toBeVisible();
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.screenshot({ path: info.outputPath('saved-view-small.png') });
    await button(panel, 'Cancel').tap();
    await button(panel, 'Close').tap();
    await page.reload();
    await reopen(page, name, 'ship', 'complete');
  });
});

test('expanding and inspecting the graph keeps the selection, pan, zoom, reader scroll and focus on return', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 480 });
  await page.goto(link('roadmap-map'));
  const reader = page.getByRole('region', { name: 'Roadmap reader' });
  await reader.locator('[data-rm=dependencies]').click({ timeout: 30000 });
  const canvas = reader.locator('.net-scroll');
  const node = canvas.locator('.net-node').first();
  await node.press('Enter');
  await expect(node).toHaveAttribute('aria-pressed', 'true');
  const selected = await node.getAttribute('data-rm');
  const actual = button(reader, 'Actual size');
  await actual.click();
  for (let i = 0; i < 2; i++) await button(reader, 'Zoom in').click();
  await expect(actual).toHaveText('200%');
  const adjust = button(reader, 'Full screen · Roadmap');
  await adjust.focus();
  const offset = () => reader.evaluate(el => {
    const area = el.querySelector('.net-scroll');
    return [el.scrollTop, area.scrollLeft, area.scrollTop];
  });
  await canvas.evaluate(el => el.scrollTo(87, 62));
  await reader.evaluate(el => { el.scrollTop = 48; });
  const before = await offset();
  expect(before[0]).toBeGreaterThan(0);
  expect(Math.max(...before.slice(1))).toBeGreaterThan(0);
  const address = page.url();
  await page.keyboard.press('Enter');
  await expect(reader).toHaveAttribute('data-expanded-visual', /^(native|window)$/);
  // Let the full-screen layout settle before opening the top-layer preview.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await node.focus();
  await expect(node).toBeFocused();
  const preview = reader.getByRole('tooltip');
  await expect(preview).toContainText(await node.locator('strong').innerText());
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(node).toBeFocused();
  await expect(button(reader, 'Exit full screen')).toBeVisible();
  await canvas.evaluate(el => el.scrollTo(0, 0));
  await page.keyboard.press('Escape');
  await expect(adjust).toBeFocused();
  await expect(reader).not.toHaveAttribute('data-expanded-visual', /.+/);
  await expect(actual).toHaveText('200%');
  await expect(canvas.locator('.net-node[aria-pressed=true]')).toHaveAttribute('data-rm', selected);
  await expect(page).toHaveURL(address);
  await expect.poll(offset).toEqual(before);
});
