import { expect, test } from '@playwright/test';

test('work keeps one project-qualified feature through reload and clears it on a project change', async ({
  page,
}) => {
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
  await button('Backlog · 1').click();
  await page.reload();
  await expect(button('Backlog · 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(reader.getByText('engine upgrade')).toBeVisible();
  expect(writes).toEqual([]);
  expect(escaped).toEqual([]);
});
