import { expect, test } from '@playwright/test';

test('work keeps one project-qualified feature through reload and clears it on a project change', async ({ page }) => {
  const escaped = [];
  await page.route(/^https?:\/\/(127\.0\.0\.1|localhost):(4001|4002)\//, (route) => {
    escaped.push(route.request().url());
    return route.abort();
  });
  const writes = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && /^\/api\/(roadmap|work-control)\b/.test(new URL(req.url()).pathname)) {
      writes.push(req.url());
    }
  });
  await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
  const reader = page.locator('.rr');
  const button = (name) => reader.getByRole('button', { name, exact: true });
  await button('Work').click({ timeout: 30000 });
  await reader.getByLabel('Select a feature').fill('client upgrade');
  await button('client:FLOW-1 · client upgrade').click();
  await button('Plan this feature').click();
  await expect(reader.getByText('Stage 2 · 1')).toBeVisible();
  await expect(reader.getByText('Remove engine:FLOW-1')).toBeVisible();
  await expect(reader.getByText(/Local scenario only/)).toBeVisible();
  await button('Inspect control options').click();
  await page.reload();
  await expect(reader.getByText('client:FLOW-1 · client upgrade')).toBeVisible();
  await expect(reader.getByText(/Filing is unavailable/)).toBeVisible();
  await reader.getByLabel('Activity project').selectOption('engine');
  await expect(reader.getByText('All work in scope')).toBeVisible();
  await button('Planning').click();
  await expect(reader.getByText('Parallel work · 1 open item')).toBeVisible();
  await expect(reader.getByText('Stage 1 · 1')).toBeVisible();
  await expect(reader.getByText('engine upgrade')).toBeVisible();
  await expect(reader.getByText(/client upgrade/)).toHaveCount(0);
  await button('Active plan · 0').click();
  await expect(reader.getByText(/No open items explicitly selected/)).toBeVisible();
  await expect(reader.getByText('engine upgrade')).toHaveCount(0);
  await button('Explore parallel paths').click();
  await expect(reader.getByText('No open selections in this scope')).toBeVisible();
  await expect(reader.locator('.lp-card')).toHaveCount(0);
  await button('Back to planning').click();
  await button('Backlog · 1').click();
  await page.reload();
  await expect(button('Backlog · 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(reader.getByText('engine upgrade')).toBeVisible();
  expect(writes).toEqual([]);
  expect(escaped).toEqual([]);
});

test('full screen keeps the real roadmap canvas, zoom and keyboard focus', async ({ page }) => {
  await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
  const reader = page.locator('.rr');
  const toggle = reader.getByRole('button', { name: 'Full screen · Roadmap' });
  const zoom = reader.getByRole('button', { name: 'Actual size' });
  await reader.getByRole('button', { name: 'Zoom in' }).click({ timeout: 30000 });
  const scale = await zoom.innerText();
  const canvas = await reader.locator('.net-scroll').elementHandle();
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(reader).toHaveAttribute('data-expanded-visual', /^(native|window)$/);
  await expect(reader.getByRole('button', { name: 'Exit full screen' })).toBeVisible();
  await expect(zoom).toHaveText(scale);
  expect(await canvas.evaluate((el) => el.isConnected)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(reader).not.toHaveAttribute('data-expanded-visual', /.+/);
  await expect(zoom).toHaveText(scale);
  await toggle.click();
  await reader.getByRole('button', { name: 'Exit full screen' }).click();
  await expect(toggle).toBeVisible();
  expect(await canvas.evaluate((el) => el.isConnected)).toBe(true);
});

test('compact cards show names and reveal clipped titles on hover and focus', async ({ page }) => {
  await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
  const graph = page.locator('.net-scroll');
  await expect(graph).toBeVisible({ timeout: 30000 });
  await page.setViewportSize({ width: 280, height: 740 });
  const card = (id) => graph.locator('[data-rm="net-' + id + '"]');
  const name = 'Workspace planning and delivery across multiple independent repositories';
  await expect(graph.locator('.net-group strong')).toHaveCount(3);
  await expect(card('workspace').locator('strong')).toHaveText(name);
  for (const title of ['Client', 'Engine']) {
    const label = card(title.toLowerCase()).locator('strong');
    await expect(label).toHaveText(title);
    const bounds = await label.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const box = el.closest('button').getBoundingClientRect();
      return {
        lines: range.getClientRects().length,
        inside: text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom,
        clipped: el.scrollWidth > el.clientWidth,
      };
    });
    expect(bounds).toEqual({ lines: 1, inside: true, clipped: false });
  }
  const tip = page.getByRole('tooltip').filter({ hasText: name });
  await card('workspace').hover();
  await expect(tip).toBeInViewport({ ratio: 1 });
  await card('client').hover();
  await expect(tip).toHaveCount(0);
  await page.keyboard.press('Tab');
  await card('workspace').focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(graph.locator('.net-group strong')).toHaveCount(3);
  await expect(card('workspace').locator('strong')).toHaveText(name);
});

test.describe('narrow touch map', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 740 } });
  test('a clipped card offers the complete title before drilling into the group', async ({ page }) => {
    await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
    const graph = page.locator('.net-scroll');
    await graph.locator('[data-rm="net-workspace"]').tap({ timeout: 30000 });
    await expect(page.locator('.net-preview')).toContainText('multiple independent repositories');
    await page.getByRole('button', { name: 'Open group' }).tap();
    await expect(page.getByLabel('Explore group')).toHaveValue('workspace');
  });
});

test('grooming preserves project identity, reasons and review position without writing the backlog', async ({
  page,
}) => {
  const writes = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET' && /^\/api\/(roadmap|work-control)\b/.test(new URL(request.url()).pathname))
      writes.push(request.url());
  });
  await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
  const reader = page.locator('.rr');
  await reader.getByRole('button', { name: 'Grooming', exact: true }).click({ timeout: 30000 });
  const review = reader.getByRole('region', { name: 'Backlog grooming' });
  await expect(review.getByText('3 in backlog')).toBeVisible();
  await review.getByRole('button', { name: /No priority/ }).click();
  await review.getByRole('button', { name: /Client/i }).click();
  await expect(review.getByText('1 in backlog')).toBeVisible();
  await review
    .getByRole('navigation', { name: 'Review reasons' })
    .getByRole('button', { name: /No priority/ })
    .click();
  await expect(review.getByText('1 in backlog')).toBeVisible();
  await review
    .getByRole('navigation', { name: 'Review reasons' })
    .getByRole('button', { name: /No priority/ })
    .click();
  await review.getByRole('button', { name: /client upgrade/ }).click();
  await expect(reader.getByLabel('Feature detail').getByText('No priority is recorded.')).toBeVisible();
  await page.reload();
  await expect(reader.getByLabel('Feature detail')).toContainText('client:FLOW-1');
  await expect(review.getByRole('button', { name: /No priority/ }).first()).toHaveAttribute('aria-pressed', 'true');
  await reader.getByRole('button', { name: 'Close review' }).click();
  await review.getByRole('button', { name: 'All groups' }).click();
  await review.getByLabel('Search backlog').fill('engine upgrade');
  await expect(review.getByRole('button', { name: /Client/i })).toHaveCount(0);
  await review.getByRole('button', { name: /Engine/i }).click();
  await review.getByRole('button', { name: /engine upgrade/ }).click();
  await reader.getByRole('button', { name: 'Plan work' }).click();
  await expect(reader.getByText('engine:FLOW-1 · engine upgrade').first()).toBeVisible();
  await page.goBack();
  await expect(reader.getByLabel('Feature detail')).toContainText('engine:FLOW-1');
  await expect(review.getByLabel('Search backlog')).toHaveValue('engine upgrade');
  expect(writes).toEqual([]);
});

test('grooming can plan across projects, follow external inputs and return without writes', async ({ page }) => {
  const writes = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && /^\/api\/(roadmap|work-control)\b/.test(new URL(req.url()).pathname))
      writes.push(req.url());
  });
  await page.goto(process.env.FLOW_COCKPIT_URL + '/?view=roadmap-map');
  const reader = page.locator('.rr');
  const button = (name) => reader.getByRole('button', { name, exact: true });
  await button('Grooming').click({ timeout: 30000 });
  await button('Items').click();
  const check = (project) => reader.getByLabel('Select ' + project + ':FLOW-1', { exact: true });
  await check('client').check();
  await check('workspace').check();
  await button('Plan selection').click();
  await expect(reader.getByText('3 remaining steps')).toBeVisible();
  await expect(reader.getByText('1 outside scope')).toBeVisible();
  await page.reload();
  const engine = reader.locator('[data-rm="lane-engine:FLOW-1"]');
  await expect(engine).toContainText('engine upgrade');
  await expect(engine).toHaveAttribute('data-outside', 'true');
  await engine.click();
  await expect(reader.getByLabel('Selected step')).toContainText('Unlocks');
  await button('Set as target').click();
  await expect(reader.getByText('1 remaining step')).toBeVisible();
  await button('All selected paths').click();
  await expect(reader.getByText('3 remaining steps')).toBeVisible();
  await button('Planning board').click();
  await expect(button('Grooming selection · 2')).toHaveAttribute('aria-pressed', 'true');
  const board = reader.getByLabel('Parallel planning stages');
  await expect(board.getByText('Stage 2 · 1')).toBeVisible();
  await expect(board.getByText('Stage 3 · 1')).toBeVisible();
  await expect(board.getByText('engine upgrade')).toHaveCount(0);
  await button('Preview waves').click();
  const waves = reader.getByLabel('Proposed execution waves');
  await expect(waves.locator('article')).toHaveCount(3);
  await expect(waves.locator('.ex-card').first()).toContainText('engine upgrade');
  await button('Monitor wave').first().click();
  await expect(reader.getByText('Monitoring wave · 1 planned')).toBeVisible();
  await button('Back to waves').click();
  await waves.locator('.ex-card').last().click();
  await expect(reader.getByLabel('Start a filed unit')).toBeVisible();
  await button('Learning').click();
  await expect(reader.getByLabel('Execution outcomes')).toBeVisible();
  await button('Plan waves').click();
  await reader.getByLabel('Execution readiness').getByRole('button', { name: 'Parallel paths' }).click();
  await expect(engine).toBeVisible();
  await button('Back to grooming').click();
  await expect(check('client')).toBeChecked();
  await expect(check('workspace')).toBeChecked();
  await expect(check('engine')).not.toBeChecked();
  expect(writes).toEqual([]);
});
