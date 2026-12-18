// OV-009 Explain the queue. Right answer: every queue row with its decision and the source's blocker text; the decision
// time is the cadence generatedAt; the next evaluation has no source field, so it must read unavailable (no invention).
import { expect, test } from '@playwright/test';
import { DENIED, KEPT, NO_FIGURES, UNAVAILABLE, fleet, hhmm, keptThenLost, main, text, visit, want } from './helpers.js';

test('OV-009-a every queue row is listed with its decision', async ({ page }) => {
  await visit(page, 'queue');
  const t = await text(main(page));
  for (const q of want.queue) {
    expect(t).toContain(q.title);
    expect(t).toMatch(new RegExp(q.decision + '[^]*' + q.title.slice(0, 10) + '|' + q.title.slice(0, 10) + '[^]*' + q.decision));
  }
});

test('OV-009-b a blocked row gives the blocker from its record, word for word', async ({ page }) => {
  await visit(page, 'queue');
  const t = await text(main(page));
  for (const q of want.blocked) expect(t).toContain(q.blocker);
});

test('OV-009-c the decision time is the cadence generatedAt', async ({ page }) => {
  await visit(page, 'queue');
  await expect(page.getByTestId('queue-decided-at')).toContainText(hhmm(fleet.sources.cadence.value.generatedAt));
});

test('OV-009-d the next evaluation reads unavailable because the source carries none', async ({ page }) => {
  await visit(page, 'queue');
  const n = page.getByTestId('queue-next-eval');
  await expect(n).toContainText(UNAVAILABLE);
  await expect(n).not.toContainText(/\b\d{1,2}:\d{2}\b/);
});

test('OV-009-e empty: an empty queue says nothing is waiting, with no counts', async ({ page }) => {
  await visit(page, 'queue', 'empty');
  const t = await text(main(page));
  expect(t).toMatch(/(nothing|no work|no rows|queue is empty)[^.]*(queue|waiting|recorded)?/i);
  expect(t).not.toMatch(NO_FIGURES);
});

test('OV-009-f denied: access refused named, no rows', async ({ page }) => {
  await visit(page, 'queue', 'denied');
  const t = await text(main(page));
  expect(t).toMatch(DENIED);
  expect(t).not.toContain(want.queue[0].title);
});

test('OV-009-g stale: kept rows say they are last known and keep their decision time', async ({ page }) => {
  await keptThenLost(page, 'queue', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(KEPT);
  expect(t).toContain(want.queue[0].title);
  expect(t).toContain(hhmm(fleet.sources.cadence.value.generatedAt));
});

test('OV-009-h offline with no earlier reading: unavailable, no rows', async ({ page }) => {
  await visit(page, 'queue', 'offline');
  const t = await text(main(page));
  expect(t).toMatch(UNAVAILABLE);
  expect(t).not.toContain(want.queue[0].title);
});
