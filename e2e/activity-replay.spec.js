import { expect, test } from '@playwright/test';
import { writeFileSync, readFileSync, rmSync } from 'node:fs';
import { addLaunch } from './activity-launch.mjs';
import { run } from './activity-project.mjs';

test('inspect each transfer, follow its exact attempt and return to the playhead with keyboard focus', async ({ page }) => {
  await run(page, async ({ area, accept, visit, open, journal, delivered }) => {
    const accepted = accept();
    const original = readFileSync(journal);
    await open(visit);
    const evidence = area.locator('.activity-evidence');
    await expect(evidence).toContainText('Sent', { timeout: 25000 });
    await expect(evidence).toContainText('Unconfirmed');
    await expect(area.getByRole('group', { name: 'Recorded events' }).getByRole('button')).toHaveCount(1);
    await area.getByRole('button', { name: 'Next event' }).press('Enter');
    await expect(evidence).toContainText('Delivered');
    await expect(area).toContainText('acceptance unconfirmed');
    await expect(area).not.toContainText(accepted.event);
    await area.getByText('Receipt and identity').click();
    await expect(evidence).toContainText('test-delivery');
    await expect(evidence).toContainText(delivered.event);
    await area.getByRole('button', { name: 'Zoom in' }).click();
    await area.getByRole('button', { name: /app.*TEST-EXPORT/ }).first().click();
    await area.getByRole('button', { name: 'Inspect handoff revision 1' }).click();
    await expect(area.getByRole('region', { name: 'Recorded attempt' })).toContainText('attempt-TEST-EXPORT');
    await expect(area.locator('ol li')).toHaveCount(2);
    await page.goBack();
    await expect(area.getByRole('button', { name: 'Inspect handoff revision 1' })).toBeFocused();
    await expect(area.getByRole('button', { name: 'Reset map' })).toContainText('125%');
    await expect(area.getByRole('slider')).toHaveValue('1');
    await area.getByRole('button', { name: 'Next event' }).click();
    await expect(evidence.locator('.activity-state')).toHaveText('Accepted');
    await expect(area).toContainText('0 waiting');
    await page.reload();
    await expect(area.getByRole('slider')).toHaveValue('2');
    await expect(area.getByRole('button', { name: 'Replay', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await area.getByRole('button', { name: /Full screen/ }).click();
    await expect(area).toHaveAttribute('data-expanded-visual', /native|window/);
    await page.keyboard.press('Escape');
    await expect(area.getByRole('slider')).toHaveValue('2');
    expect(readFileSync(journal)).toEqual(original);
  });
});

test('Live and Replay share a selection and a late acknowledgment stays out until a fresh read', async ({ page }) => {
  await run(page, async ({ area, accept, base, journal }) => {
    await page.goto(base + '/?view=first&tab=work');
    await page.getByRole('group', { name: 'Flow views' }).getByRole('button', { name: 'Activity' }).click({ timeout: 25000 });
    await expect(area.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(area.getByRole('slider')).toHaveValue('1');
    await area.getByRole('button', { name: 'Replay', exact: true }).click();
    accept();
    const after = readFileSync(journal);
    await expect(area).toContainText('acceptance unconfirmed');
    await area.getByRole('button', { name: 'Refresh activity' }).click();
    await expect(area.getByRole('slider')).toHaveAttribute('max', '2');
    await expect(area.getByRole('slider')).toHaveValue('1');
    await area.getByRole('button', { name: 'First event' }).click();
    await area.getByRole('combobox', { name: 'Replay speed' }).selectOption('4');
    await area.getByRole('button', { name: 'Play replay' }).click();
    await expect(area.getByRole('slider')).toHaveValue('2');
    await area.getByRole('searchbox').fill('reviewer');
    await expect(area.locator('.activity-agent').filter({ hasText: 'reviewer' })).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(area.locator('.activity-evidence')).toBeVisible();
    expect(await area.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    const graph = area.getByLabel('Pan collaboration map');
    expect(await graph.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(area.getByRole('region', { name: 'Collaboration map' })).toContainText('1 group');
    await expect(area.getByRole('region', { name: 'Collaboration map' })).not.toContainText('1 groups');
    await area.locator('.activity-group').click();
    await expect(area.locator('.activity-group')).toHaveAttribute('aria-expanded', 'false');
    expect(readFileSync(journal)).toEqual(after);
  });
});

test('a lost selection, a wrong project and unreadable records never show another attempt', async ({ page }) => {
  await run(page, async ({ area, open, visit, journal }) => {
    await open({ ...visit, workspace: 'other' });
    await expect(page.getByText(/incomplete or belongs to a different workspace/)).toBeVisible({ timeout: 25000 });
    await expect(area).toHaveCount(0);
    await open({ ...visit, event: 'no-longer-there' });
    await expect(area.getByRole('alert')).toContainText('selected event is unavailable', { timeout: 25000 });
    await expect(area).not.toContainText('TEST-EXPORT');
    await area.getByRole('button', { name: 'Return to interval' }).click();
    await expect(area).toContainText('TEST-EXPORT');
    writeFileSync(journal, '{');
    await area.getByRole('button', { name: 'Refresh activity' }).click();
    await expect(area.getByRole('alert')).toContainText('Showing the last reading');
    rmSync(journal);
    await area.getByRole('button', { name: 'Retry' }).click();
    await expect(area).toContainText('No recorded events');
  });
});

test('a copied link to an earlier transfer opens that exact attempt or says it is missing', async ({ page }) => {
  await run(page, async ({ area, open, visit, offer, delivered, journal }) => {
    offer('TEST-SECOND');
    await open({ ...visit, event: delivered.event });
    await expect(area.getByRole('slider')).toHaveValue('2', { timeout: 25000 });
    const earlier = area.getByRole('group', { name: 'Recorded events' }).getByRole('button', { name: /TEST-SECOND/ });
    await earlier.click();
    await area.getByRole('button', { name: 'Inspect handoff revision 1' }).click();
    await expect(area).toContainText('attempt-TEST-SECOND');
    const copied = page.url();
    const fresh = await page.context().newPage();
    try {
      await fresh.goto(copied);
      const detail = fresh.getByRole('region', { name: 'Recorded attempt' });
      await expect(detail).toContainText('attempt-TEST-SECOND', { timeout: 25000 });
      await expect(detail).not.toContainText('attempt-TEST-EXPORT');
      await fresh.getByRole('button', { name: 'Back to Activity' }).click();
      await expect(fresh.getByRole('slider', { name: 'Event position' })).toHaveValue('2');
      writeFileSync(journal, readFileSync(journal, 'utf8').split('\n').filter(s => !s.includes('TEST-SECOND')).join('\n'));
      await fresh.goto(copied);
      await expect(fresh.getByText(/This attempt is unavailable/)).toBeVisible({ timeout: 25000 });
      await expect(detail).toHaveCount(0);
    } finally { await fresh.close(); }
  });
});

test('Skyline replays its selected hour and returns to the same hour, and lanes use the ribbon range', async ({ page }) => {
  await run(page, async ({ area, base, visit }) => {
    await page.goto(base + '/?view=day&liveLook=sky&liveDay=week');
    const hours = page.getByRole('combobox', { name: 'Inspect an hour' });
    await expect(hours).toBeVisible({ timeout: 25000 });
    const when = new Date(visit.from);
    const key = [when.getFullYear(), String(when.getMonth() + 1).padStart(2, '0'), String(when.getDate()).padStart(2, '0')].join('-') +
      String(when.getHours()).padStart(2, '0') + ':00';
    await hours.selectOption(key);
    const button = page.getByRole('button', { name: 'Replay hour' });
    await button.press('Enter');
    await expect(area.getByRole('slider')).toBeVisible();
    const range = new URL(page.url()).searchParams;
    expect(+range.get('flowFrom')).toBe(when.setMinutes(0, 0, 0));
    expect(+range.get('flowUntil')).toBe(when.getTime() + 3600000);
    await expect(area.getByRole('button', { name: 'Replay', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Return to Skyline' }).click();
    await expect(hours).toHaveValue(key);
    await expect(button).toBeFocused();
    await page.getByRole('button', { name: 'Lanes timeline' }).click();
    const laneButton = page.getByRole('button', { name: 'Replay interval' });
    await laneButton.click();
    await expect(area.getByRole('slider')).toBeVisible();
    const window = new URL(page.url()).searchParams;
    expect(+window.get('flowFrom')).toBeLessThanOrEqual(Date.now());
    expect(+window.get('flowUntil')).toBeGreaterThan(+window.get('flowFrom'));
    await page.getByRole('button', { name: 'Return to Lanes' }).click();
    await expect(laneButton).toBeFocused();
  });
});

test('Live keeps following after the rolling window and surrounding room refresh twice', async ({ page }) => {
  await run(page, async ({ area, accept, base, offer }) => {
    await page.clock.install({ time: new Date() });
    await page.goto(base + '/?view=first&tab=work');
    await page.getByRole('group', { name: 'Flow views' }).getByRole('button', { name: 'Activity' }).click({ timeout: 25000 });
    const live = area.getByRole('button', { name: 'Live', exact: true });
    await expect(area.getByRole('slider')).toHaveValue('1');
    for (const [change, last] of [[accept, '2'], [() => offer('TEST-SHIPPING'), '3']]) {
      change();
      const response = page.waitForResponse(r => r.url().includes('/api/builds/activity/replay?') && r.ok());
      await page.clock.fastForward(31_000);
      await response;
      await expect(area.getByRole('slider')).toHaveValue(last);
      await page.evaluate(() => window.dispatchEvent(new Event('compose:reader-place')));
      await expect(live).toHaveAttribute('aria-pressed', 'true');
    }
    await area.getByRole('button', { name: 'Replay', exact: true }).click();
    await page.reload();
    await expect(live).toHaveAttribute('aria-pressed', 'false');
    await expect(area.getByRole('slider')).toHaveValue('3');
  });
});

test('a failed direct attempt read offers a way back to the selected activity', async ({ page }) => {
  await run(page, async ({ area, journal, visit, open, delivered }) => {
    const original = readFileSync(journal);
    writeFileSync(journal, '{');
    await open({ ...visit, event: delivered.event, inspect: true });
    await expect(area.getByRole('alert')).toContainText('could not be refreshed', { timeout: 25000 });
    writeFileSync(journal, original);
    await area.getByRole('button', { name: 'Back to Activity' }).click();
    await area.getByRole('button', { name: 'Retry' }).click();
    await expect(area.getByRole('slider')).toHaveValue('1');
    await expect(area.locator('.activity-evidence')).toContainText('Delivered');
    expect(readFileSync(journal)).toEqual(original);
  });
});

test('a density bar seeks by time while event stepping still visits each individual receipt', async ({ page }) => {
  await run(page, async ({ open, area, visit, accept, offer }) => {
    offer('TEST-CORRECTIONS');
    accept();
    await open({ ...visit, until: visit.from + 60 * 60_000 });
    const density = area.getByRole('group', { name: 'Activity by time' });
    await expect(density.getByRole('button')).toHaveCount(3, { timeout: 25000 });
    await density.getByRole('button').last().click();
    await expect(area.getByRole('slider')).toHaveValue('3');
    await expect(area.locator('.activity-state')).toHaveText('Accepted');
    await density.getByRole('button').first().click();
    await expect(area.getByRole('slider')).toHaveValue('0');
    await area.getByRole('button', { name: 'Next event' }).click();
    await expect(area.getByRole('slider')).toHaveValue('1');
    await expect(area.locator('.activity-state')).toHaveText('Sent');
  });
});

test('open waits lead straight to their receipt and clear individually on acceptance', async ({ page }) => {
  await run(page, async ({ area, offer, visit, open, accept, delivered }) => {
    offer('TEST-SECOND');
    accept();
    const loaded = page.waitForResponse(r => r.url().includes('/api/builds/activity/replay?') && r.ok());
    await open({ ...visit, event: delivered.event });
    const { events } = await (await loaded).json();
    expect(events.map(e => e.kind)).toEqual(['sent', 'sent', 'delivered', 'accepted']);
    const waiting = area.getByRole('region', { name: 'Waiting at this point' });
    await expect(waiting.getByRole('button')).toHaveCount(2, { timeout: 25000 });
    await waiting.getByRole('button', { name: /TEST-SECOND/ }).click();
    await expect(area.locator('.activity-evidence')).toContainText('TEST-SECOND');
    await expect(area.getByRole('slider')).toHaveValue('2');
    await area.getByRole('button', { name: 'Next event' }).click();
    await expect(waiting.getByRole('button')).toHaveCount(1);
    await expect(waiting).not.toContainText('TEST-EXPORT');
    await expect(waiting).toContainText('TEST-SECOND');
    await area.getByRole('searchbox').fill('TEST-EXPORT');
    await expect(waiting).toHaveCount(0);
    await expect(area).toContainText('0 waiting');
  });
});

test('a launch wave stays visible without revealing a future lane or merging it with a task of the same name', async ({ page }, info) => {
  await run(page, async ({ area, open, visit, base }) => {
    const range = new URLSearchParams({ from: new Date(visit.from).toISOString(), until: new Date(visit.until).toISOString() });
    const response = await fetch(base + '/api/builds/activity/replay?' + range, {
      headers: { 'X-Compose-Workspace-Id': visit.workspace },
    });
    expect(response.ok).toBe(true);
    const result = await response.json();
    expect(result.events.filter(e => e.source === 'launch').map(e => [e.kind, e.wave, e.lane]))
      .toEqual([['requested', 'winter', undefined], ['ended', 'winter', 'TEST-EXPORT']]);
    expect(JSON.stringify(result)).not.toContain('test-host');
    await open({ ...visit, event: 'test-request' });
    const evidence = area.locator('.activity-evidence');
    await expect(evidence).toContainText('Wave winter', { timeout: 25000 });
    await expect(evidence).toContainText('Lane unconfirmed');
    await expect(area.getByText('Lane TEST-EXPORT', { exact: true })).toHaveCount(0);
    const search = area.getByRole('searchbox', { name: 'Find activity' });
    await search.fill('lane TEST-EXPORT');
    await expect(area.locator('.activity-group')).toHaveCount(0);
    await search.clear();
    await area.getByRole('button', { name: 'Next event' }).click();
    await expect(evidence).toContainText('Lane TEST-EXPORT');
    await expect(area.locator('.activity-group')).toHaveCount(2);
    await area.locator('.activity-network').screenshot({ path: info.outputPath('map.png') });
    await expect(area.locator('.activity-group').getByText('TEST-EXPORT', { exact: true })).toHaveCount(1);
    await expect(area.locator('.activity-group').getByText('Lane TEST-EXPORT', { exact: true })).toHaveCount(1);
    await search.fill('wave winter');
    await expect(area.locator('.activity-state')).toHaveText('Ended');
    await expect(area.locator('.activity-rows')).not.toContainText('Delivered');
    await area.getByRole('button', { name: 'Inspect attempt 1' }).click();
    const attempt = area.getByRole('region', { name: 'Recorded attempt' });
    await expect(attempt).toContainText('winter');
    await expect(attempt).toContainText('TEST-EXPORT');
    await expect(attempt.locator('ol li')).toHaveCount(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await attempt.screenshot({ path: info.outputPath('attempt-390.png') });
    await page.goBack();
    await expect(search).toHaveValue('wave winter');
    await area.getByRole('button', { name: 'Previous event' }).click();
    await expect(evidence).toContainText('Lane unconfirmed');
    await expect(area.getByText('Lane TEST-EXPORT', { exact: true })).toHaveCount(0);
    await expect(area.locator('.activity-rows')).not.toContainText('Ended');
  }, addLaunch);
});

test('Dates preserves each untouched endpoint and shows the day in both event lists', async ({ page }) => {
  await run(page, async ({ visit, area, open, delivered }) => {
    const from = visit.from - 86_400_000 + 123, until = visit.from + 60_456;
    await open({ ...visit, from, until, event: delivered.event });
    const rows = area.getByRole('group', { name: 'Recorded events' });
    await expect(rows.getByRole('button')).toHaveCount(2, { timeout: 25000 });
    const date = await page.evaluate(ms => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(ms), visit.from + 60_000);
    await expect.soft(rows.locator('time').first()).toContainText(date);
    await area.getByRole('button', { name: 'Inspect handoff revision 1' }).click();
    await expect.soft(area.locator('li time').last()).toContainText(date);
    await area.getByRole('button', { name: 'Back to Activity' }).click();
    const dates = area.getByRole('button', { name: 'Dates', exact: true });
    const apply = area.getByRole('button', { name: 'Show interval' });
    const bounds = () => ['flowFrom', 'flowUntil'].map(k => Number(new URL(page.url()).searchParams.get(k)));
    await dates.click();
    await apply.click();
    await expect(apply).toHaveCount(0);
    expect(bounds()).toEqual([from, until]);
    await expect(area.locator('.activity-state')).toHaveText('Delivered');
    await dates.click();
    const start = area.getByLabel('From', { exact: true });
    const value = await start.inputValue();
    const edit = value.slice(0, 11) + (value.endsWith('00:00') ? '01:00' : '00:00');
    await start.fill(edit);
    await apply.click();
    await expect(apply).toHaveCount(0);
    expect(bounds()).toEqual([await page.evaluate(value => Date.parse(value), edit), until]);
  });
});
