/**
 * effort-summaries-cap.test.js: the default number of automatic Monitor summary calls in a day, and that an explicit
 * limit, 0 included, keeps its meaning. The real summarizer over a throwaway data folder; the model run is a stand-in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CACHE_FILE, createEffortSummarizer, summarySettings } from '../lib/effort-summaries.js';

const doc = () => ({ waiting: [], efforts: [{ id: 'E', kind: 'wave', name: 'Payments',
  pieces: [{ id: 'P', name: 'Schema', state: 'moving', line: { text: 'Schema is in build', cites: ['wave:W#p'] } }] }] });

/** Asks for `tries` passes on one day, each one due because the run before it failed. Returns how many ran. */
async function passesMade(t, settings, tries) {
  const dataDir = mkdtempSync(join(tmpdir(), 'effort-cap-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  let calls = 0;
  const warnings = [];
  const summ = createEffortSummarizer({ dataDir, settings: () => ({ min_interval_min: 0, ...settings }),
    run: async () => { calls += 1; return { ok: false, why: 'stand-in' }; }, warn: (w) => warnings.push(w) });
  for (let i = 0; i < tries; i++) await summ.schedule(summ.merge(doc(), {}).plan);
  return { calls, status: summ.status(), warnings };
}

test('with no setting, at most 20 automatic summary calls are made in a day', async (t) => {
  const { calls, status, warnings } = await passesMade(t, {}, 23);
  assert.equal(calls, 20);
  assert.equal(status.cap, 20);
  assert.equal(status.passesToday, 20);
  assert.ok(warnings.some((w) => /daily cap of 20 passes is reached/.test(w)), warnings.join('\n'));
});

test('a cache that cannot be read reports no count, never 0', (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'effort-cap-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  writeFileSync(join(dataDir, CACHE_FILE), '{ not json');
  const status = createEffortSummarizer({ dataDir, settings: () => ({}), run: async () => ({ ok: false }), warn: () => {} }).status();
  assert.equal(status.passesToday, null);
  assert.equal(status.cap, 20);
});

test('an explicit limit keeps its meaning, 0 included', async (t) => {
  for (const [limit, tries, made] of [[0, 3, 0], [2, 4, 2], [25, 27, 25]]) {
    const { calls, status } = await passesMade(t, { max_passes_per_day: limit }, tries);
    assert.equal(calls, made, 'limit ' + limit);
    assert.equal(status.cap, limit);
  }
  assert.equal(summarySettings({ max_passes_per_day: 200 }).max_passes_per_day, 200);
});
