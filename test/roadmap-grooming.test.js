import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { reviewBacklog, filterReview, groupReview, summarize } from '../src/components/roadmap/reader/grooming.js';

const item = (id, values = {}) => ({
  id,
  title: id,
  status: 'PLANNED',
  project: 'app',
  priority: 'HIGH',
  parent: 'a',
  depends_on: [],
  ...values,
});
function review(features, events = [], project = '') {
  const data = {
    features,
    project: 'app',
    at: '2026-12-19T12:00:00Z',
    blocks: [
      { id: 'a', title: 'Hardening' },
      { id: 'p', title: 'On hold', status: 'PARKED' },
    ],
  };
  return reviewBacklog(data, catalog(features), project, events);
}

test('grooming follows planning eligibility and keeps in-progress backlog work visible', () => {
  const result = review(
    [
      item('new'),
      item('started', { status: 'IN_PROGRESS' }),
      item('blocked', { status: 'BLOCKED' }),
      item('selected', { commitment: 'active' }),
      item('later', { status: 'PARKED' }),
      item('landed', { status: 'LANDED' }),
      item('old', { status: 'SUPERSEDED' }),
      item('other', { project: 'another' }),
      item('gone', { status: 'KILLED' }),
    ],
    [],
    'app',
  );
  assert.deepEqual(result.entries.map((e) => e.row.id).sort(), ['blocked', 'new', 'started']);
  assert.equal(result.flagged, 0);
});

test('reports distinct items, title matches and placement evidence without calling a hardening group a bug', () => {
  const features = [
    item('alpha', { title: 'Build  CI — plans', priority: null, parent: 'p', landedWork: true }),
    item('beta', { title: 'build ci plans', placed_by: 'unplaced' }),
    item('gamma', { title: 'build ci plans', project: 'other' }),
    item('delta', { ambiguous: true }),
    item('epsilon', { title: 'Build CI plans', commitment: 'active' }),
  ];
  const result = review(features);
  assert.equal(result.flagged, 3);
  assert.deepEqual(
    result.entries.find((x) => x.row.id === 'alpha').peers.map((x) => x.id),
    ['beta'],
  );
  assert.equal(result.counts.duplicates, 3);
  assert.equal(result.counts.placement, 2);
  assert.equal(result.counts.priority, 1);
  assert.equal(result.counts.status, 1);
  assert.deepEqual(
    filterReview(result, { check: 'duplicates', bucket: 'p', query: 'ci' }).map((e) => e.row.id),
    ['alpha'],
  );
  assert.equal(filterReview(result, { query: 'hardening' }).length, 3);
  assert.equal(features[0].status, 'PLANNED');
});

test('old change evidence uses the newest known event per item and never treats missing dates as stale', () => {
  const r = review(
    [item('quiet'), item('unknown'), item('recent')],
    [
      { id: 'quiet', ts: '2026-01-12T12:00:00Z' },
      { id: 'unknown', ts: 'invalid' },
      { id: 'recent', ts: '2026-12-18T12:00:00Z' },
      { id: 'recent', ts: '2026-03-02T12:00:00Z' },
    ],
  );
  assert.equal(r.dated, 2);
  assert.deepEqual(
    filterReview(r, { check: 'age' }).map((e) => e.row.id),
    ['quiet'],
  );
  assert.equal(r.flagged, 1);
});

test('group drill-down keeps cross-group matches and reports the group denominator after filtering', () => {
  const result = review([
    item('a', { title: 'Shared', priority: null }),
    item('b'),
    item('c', { title: 'Shared', parent: 'p' }),
  ]);
  const group = summarize(filterReview(result, { bucket: 'a' }));
  assert.equal(group.counts.duplicates, 1);
  assert.equal(group.flagged, 1);
  assert.equal(group.dated, 0);
  const filtered = filterReview(group, { check: 'priority' });
  assert.equal(filtered[0].peers[0].id, 'c');
  assert.deepEqual(groupReview(filtered, result.entries), [
    { id: 'a', title: 'Hardening', total: 2, count: 1, flagged: 1 },
  ]);
});

test('work class review explains explicit signals and never classifies a group by its name', () => {
  const reviewSet = review([
    item('one', { bug: true, class: 'code' }),
    item('two', { title: 'Review permissions', class: 'review' }),
    item('three', { title: 'Document the launch' }),
    item('four'),
  ]);
  const flagged = filterReview(reviewSet, { check: 'classification' });
  assert.deepEqual(
    flagged.map((e) => e.row.id),
    ['one', 'three'],
  );
  assert.match(flagged[0].reasons.classification, /Bug filing suggests fix/);
  assert.equal(flagged[0].row.class, 'code');
});
