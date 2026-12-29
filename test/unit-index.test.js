/**
 * COMP-COCKPIT-RIBBON-FEED-1: `buildUnitIndex({withEvents})`. One row table: without it the index is exactly what it was
 * (no `events` key, so `/api/units/index` is unchanged); with it every unit carries the raw interval lists the ribbon draws.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildUnitIndex } from '../lib/unit-index.js';

const NOW = Date.parse('2026-10-31T12:00:00Z');
const ROW = {
  title: 'T', state: 'landed', ready_at: '2026-10-31T01:00:00Z', dispatched_at: '2026-10-31T01:10:00Z', author_done_at: '2026-10-31T01:40:00Z',
  landed_at: '2026-10-31T03:00:00Z', account: 'seat2',
  reviews: [{ round: 1, dispatched_at: '2026-10-31T01:50:00Z', at: '2026-10-31T02:00:00Z' }],
  gates: [{ n: 1, started_at: '2026-10-31T02:30:00Z', done_at: '2026-10-31T02:40:00Z' }],
  deploys: [{ host: 'h', at: '2026-10-31T03:10:00Z', sha: 'abc' }],
};

describe('buildUnitIndex withEvents', () => {
  // [name, option, check(index)]
  const ROWS = [
    ['default: no events key', undefined, (ix) => assert.equal('events' in ix.units[0], false)],
    ['false: no events key', false, (ix) => assert.equal('events' in ix.units[0], false)],
    ['true: raw lists and stamps, shallow copies', true, (ix) => {
      const e = ix.units[0].events;
      assert.deepEqual(e.reviews, ROW.reviews);
      assert.notEqual(e.reviews[0], ROW.reviews[0]);
      assert.deepEqual(e.deploys, ROW.deploys);
      assert.deepEqual([e.ready_at, e.dispatched_at, e.landed_at, e.account], [ROW.ready_at, ROW.dispatched_at, ROW.landed_at, 'seat2']);
      assert.deepEqual([e.owner_waits, e.fix_runs, e.fixes], [[], [], []]);
    }],
  ];
  for (const [name, withEvents, check] of ROWS) {
    it(name, async () => {
      const root = mkdtempSync(join(tmpdir(), 'unit-index-ev-'));
      try {
        mkdirSync(join(root, 'queues'));
        writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units: { U1: ROW } }));
        const ix = await buildUnitIndex({ queuesDir: join(root, 'queues'), now: NOW, ...(withEvents === undefined ? {} : { withEvents }) });
        check(ix);
        if (!withEvents) {
          const stripped = await buildUnitIndex({ queuesDir: join(root, 'queues'), now: NOW, withEvents: true });
          assert.deepEqual(stripped.units.map(({ events, ...u }) => u), ix.units);
        }
      } finally { rmSync(root, { recursive: true, force: true }); }
    });
  }
});

describe('buildUnitIndex waiting (COMP-COCKPIT-FIXES-1 B)', () => {
  // [name, row fields, expected waiting]. A finished or dead-state unit never waits, on review or on the owner.
  const DEAD = ['retired', 'superseded', 'folded', 'parked', 'held', 'closed', 'done', 'cancelled', 'killed'];
  const AUTHORED = { author_done_at: '2026-10-31T01:00:00Z' };
  const OPEN_WAIT = { owner_waits: [{ start: '2026-10-31T01:00:00Z' }] };
  const ROWS = [
    ['live state review: still waiting on review', { state: 'review', ...AUTHORED }, 'review'],
    ['live state fix with an open owner wait: still waiting on the owner', { state: 'fix', ...AUTHORED, ...OPEN_WAIT }, 'owner'],
    ['landed unit with an open owner wait: finished, not waiting', { state: 'landed', landed_at: '2026-10-31T03:00:00Z', ...OPEN_WAIT }, null],
    ...DEAD.map((state) => [`dead state ${state}, authored and unreviewed: not waiting on review`, { state, ...AUTHORED }, null]),
    ...DEAD.map((state) => [`dead state ${state} with an open owner wait: not waiting on the owner`, { state, ...OPEN_WAIT }, null]),
  ];
  it('is table-driven', async () => {
    const root = mkdtempSync(join(tmpdir(), 'unit-index-wait-'));
    try {
      mkdirSync(join(root, 'queues'));
      const units = Object.fromEntries(ROWS.map(([, f], i) => [`U${i}`, f]));
      writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units }));
      const ix = await buildUnitIndex({ queuesDir: join(root, 'queues'), now: NOW });
      assert.equal(ix.units.length, ROWS.length);
      ROWS.forEach(([name, , want], i) => assert.equal(ix.units.find((u) => u.id === `U${i}`).waiting, want, name));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('ownerWaitSince is the open owner wait start (COUNT-ONE-1)', async () => {
    // [name, row fields, expected ownerWaitSince, expected waiting]
    const SINCE_ROWS = [
      ['an open wait', { owner_waits: [{ start: '2026-10-31T01:00:00Z' }] }, '2026-10-31T01:00:00Z', 'owner'],
      ['an ended wait then an open one: the open start', { owner_waits: [{ start: '2026-10-30T01:00:00Z', end: '2026-10-30T02:00:00Z' }, { start: '2026-10-31T05:00:00Z' }] }, '2026-10-31T05:00:00Z', 'owner'],
      ['only an ended wait', { owner_waits: [{ start: '2026-10-30T01:00:00Z', end: '2026-10-30T02:00:00Z' }] }, null, null],
      ['no waits', {}, null, null],
      ['a landed unit with an open wait is not waiting', { landed_at: '2026-10-31T03:00:00Z', owner_waits: [{ start: '2026-10-31T01:00:00Z' }] }, null, null],
    ];
    const root = mkdtempSync(join(tmpdir(), 'unit-index-since-'));
    try {
      mkdirSync(join(root, 'queues'));
      writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units: Object.fromEntries(SINCE_ROWS.map(([, f], i) => [`U${i}`, f])) }));
      const ix = await buildUnitIndex({ queuesDir: join(root, 'queues'), now: NOW });
      SINCE_ROWS.forEach(([name, , since, waiting], i) => {
        const u = ix.units.find((x) => x.id === `U${i}`);
        assert.deepEqual([u.ownerWaitSince, u.waiting], [since, waiting], name);
        assert.equal('events' in u, false, `${name}: no events in the default shape`);
      });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
  it('DEAD_STATES has one home: ribbon-feed uses the unit-index list', async () => {
    const { DEAD_STATES } = await import('../lib/unit-index.js');
    assert.deepEqual(DEAD_STATES, DEAD);
    assert.equal('DEAD_STATES' in (await import('../lib/ribbon-feed.js')), false);
  });
});

describe('buildUnitIndex declared roadmap link (COMP-PLAN-LOOK-1 fix r2)', () => {
  // Census: one row per documented link field of the stamp writer (unit_stamps.py: `feature` COMP-FEATURE-LINK-1, `roadmap_id`
  // POCKET-WHISTLE-WINDOW-PENCIL-NAPKIN-1), plus a negative control. [name, row fields, expected {roadmapId, features}]
  const ROWS = [
    ['roadmap_id only', { roadmap_id: 'IMPORT-RABBIT-TURTLE-1', roadmap_id_source: 'sources' }, { roadmapId: 'IMPORT-RABBIT-TURTLE-1' }],
    ['feature as one code (string)', { feature: 'COMP-MODEL-AB-DECISION' }, { features: ['COMP-MODEL-AB-DECISION'] }],
    ['feature as a comma string', { feature: 'A-1, B-2' }, { features: ['A-1', 'B-2'] }],
    ['feature as a list, duplicates and blanks dropped', { feature: ['A-1', 'A-1', ' ', 7, 'B-2'] }, { features: ['A-1', 'B-2'] }],
    ['both', { feature: 'A-1', roadmap_id: 'R-1' }, { roadmapId: 'R-1', features: ['A-1'] }],
    ['negative control: neither declared', { roadmap_id: '  ', feature: [] }, {}],
  ];
  for (const [name, fields, want] of ROWS) {
    it(name, async () => {
      const root = mkdtempSync(join(tmpdir(), 'unit-index-link-'));
      try {
        mkdirSync(join(root, 'queues'));
        writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units: { U1: { state: 'review', ...fields } } }));
        const u = (await buildUnitIndex({ queuesDir: join(root, 'queues'), now: NOW })).units[0];
        assert.deepEqual({ roadmapId: u.roadmapId, features: u.features }, { roadmapId: want.roadmapId, features: want.features });
        assert.equal('roadmapId' in u, 'roadmapId' in want);
        assert.equal('features' in u, 'features' in want);
      } finally { rmSync(root, { recursive: true, force: true }); }
    });
  }
});

describe('buildUnitIndex title (COMP-PLAN-LOOK-DAY-1 fix r1, N18)', () => {
  // [unit id, stamp row fields, brief heading or null, expected title, expected source]. An empty, punctuation-only or
  // bare file-word candidate is skipped and the next source tried; none left = null (screens show the id).
  const ROWS = [
    ['P1', { title: ')' }, null, null, 'none'],
    ['P2', { title: 'report' }, '# P2: Real brief title', 'Real brief title', 'brief'],
    ['P3', { title: 'REPORT', goal: 'Fix the thing' }, null, 'Fix the thing', 'goal'],
    ['P4', { title: '  ' , goal: '--' }, '# P4: brief', null, 'none'],
    ['P5', { title: 'Report on Q3 leaks' }, null, 'Report on Q3 leaks', 'stamp'],
    ['P6', { title: 'review.md' }, '# P6 (readme)', null, 'none'],
    ['P7', { title: 'Landing note', goal: 'Sort the latest work first' }, null, 'Sort the latest work first', 'goal'],
    ['P8', { title: ', ready to land' }, '# P8: Synchronize review labels', 'Synchronize review labels', 'brief'],
    ['P9', { title: 'Write a landing note for each change' }, null, 'Write a landing note for each change', 'stamp'],
  ];
  it('is table-driven', async () => {
    const root = mkdtempSync(join(tmpdir(), 'unit-index-title-'));
    try {
      mkdirSync(join(root, 'queues'));
      for (const [id, , brief] of ROWS) {
        if (!brief) continue;
        mkdirSync(join(root, 'units', id), { recursive: true });
        writeFileSync(join(root, 'units', id, 'brief.md'), `${brief}\n`);
      }
      const units = Object.fromEntries(ROWS.map(([id, f]) => [id, { state: 'review', ...f }]));
      writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units }));
      const ix = await buildUnitIndex({ queuesDir: join(root, 'queues'), unitsDir: join(root, 'units'), now: NOW });
      for (const [id, , , title, source] of ROWS) {
        const u = ix.units.find((x) => x.id === id);
        assert.deepEqual([u.title, u.titleSource], [title, source], id);
      }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
