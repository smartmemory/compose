// Check the comparison against the actual Stratum reading, then isolate each
// reason that the two groups would no longer describe comparable work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewStore } from './helpers/lesson-review.js';
import { readLessonEvidence } from '../lib/lesson-evidence.js';
import { lessonsOf } from '../src/lib/lessonView.js';
import { lessonComparison } from '../src/lib/lessonComparison.js';

test('match a pair of lesson revisions to their counts, limits and exact runs', async t => {
  const store = reviewStore();
  t.after(store.remove);
  for (const [key, value] of Object.entries(store.env)) {
    const before = process.env[key];
    t.after(() => { if (before == null) delete process.env[key]; else process.env[key] = before; });
    process.env[key] = value;
  }
  const [lesson] = lessonsOf(await readLessonEvidence(store.root));
  const pair = lessonComparison(lesson);
  assert.deepEqual(pair.first.offered.map(o => o.runId), [store.ids.failed, store.ids.silent, store.ids.used]);
  assert.deepEqual(pair.last.offered.map(o => o.runId), [store.ids.late]);
  assert.deepEqual(pair.first.without.map(o => o.runId).sort(), [...store.ids.without].sort());
  assert.equal(pair.used, 1);
  assert.equal(pair.offers, 4);
  assert.equal(pair.unchanged, true);
  assert.equal(pair.tooFew, true);
  assert.equal(lessonComparison({ ...lesson, texts: [lesson.texts[0]] }), null);
  assert.equal(lessonComparison({ ...lesson, groups: [] }), null);
  assert.equal(lessonComparison({ ...lesson, records: false }), null);

  for (const [why, edit] of [
    ['skipped revision', (_, __, row) => row.texts[0].number++],
    ['earlier revision missing', (_, last, row) => { row.groups = [last]; }],
    ['duplicate group', (first, _, row) => row.groups.push(first)],
    ['overlapping intervals', first => { first.to = null; }],
    ['step changed', (_, last, row) => {
      last.steps = ['other'];
      row.offers.find(o => o.runId === store.ids.late).stepId = 'other';
    }],
    ['different workflow', (_, last, row) => { last.flow = row.texts[0].flow = 'different'; }],
    ['duplicate run and step', (first, _, row) => { first.others[0].runId = row.offers[0].runId; }],
    ['wrong count', first => first.offered.cameBack++],
    ['incorrect time', first => { first.others[0].at = first.to; }],
    ['unknown offer time', (_, __, row) => { row.offers[0].offeredAt = ''; }],
  ]) {
    const row = structuredClone(lesson);
    const group = revisionId => row.groups.find(g => g.revisionId === revisionId);
    edit(group(store.ids.first), group(store.ids.second), row);
    assert.deepEqual(lessonComparison(row), { unavailable: true }, why);
  }
  assert.deepEqual(lessonComparison(lesson), pair);
});
