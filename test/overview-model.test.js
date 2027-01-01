// COMP-OVERVIEW-1: deterministic graph and source semantics of the Overview model (src/overview/model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layout, model, STATE_ORDER } from '../src/overview/model.js';
import { STATE_ORDER as SERVED_ORDER } from '../lib/efforts.js';
import { byArea, cyclic, effortGraph, focusEfforts, ownerHolds, stepCounts, trace, unresolvedOf } from '../src/overview/links.js';

test('a join follows both prerequisite branches and an unlinked task stays independent', () => {
  const pieces = ['join', 'left', 'right', 'first', 'second', 'solo'].map((id) => ({ id }));
  const graph = layout({ pieces }, [
    { from: 'first', to: 'left' },
    { from: 'first', to: 'second' },
    { from: 'second', to: 'right' },
    { from: 'left', to: 'join' },
    { from: 'right', to: 'join' },
  ]);
  assert.equal(graph.nodes.get('join').depth, 3);
  assert.deepEqual(graph.nodes.get('join').parents, ['left', 'right']);
  assert.deepEqual(
    graph.loose.map((i) => i.id),
    ['solo'],
  );
  assert.equal(graph.unresolved.length, 0);
});

test('a cyclic prerequisite is flagged instead of guessing execution order', () => {
  const pieces = [{ id: 'one' }, { id: 'two' }];
  const graph = layout({ pieces }, [
    { from: 'one', to: 'two' },
    { from: 'two', to: 'one' },
  ]);
  assert.equal(graph.unresolved.length, 2);
  assert.deepEqual(graph.levels, []);
});

test('missing feeds are distinct from empty decisions and zero free seats', () => {
  const missing = model(
    'local',
    { sources: { asks: { ok: false }, seats: { ok: false } }, waiting: [] },
    null,
  );
  assert.equal(missing.decisions, null);
  assert.equal(missing.openJobs, null);
  assert.equal(missing.seats, null);
  const known = model(
    'local',
    { waiting: [], seats: { bars: [{ name: 'one', room: 0 }] } },
    {
      sources: {
        stratum: { value: { count: 3, max: 4 }, stale: true, ts: 12345 },
        cadence: { value: { readiness: { launchable: 0 } } },
      },
    },
  );
  assert.deepEqual(known.decisions, []);
  assert.equal(known.active, 3);
  assert.equal(known.launchable, 0);
  assert.equal(known.seats[0].room, 0);
  assert.deepEqual(known.stale, [{ name: 'Stratum', time: 12345 }]);
});

test('asks carry the raw owner asks for the answer flow, and are null (not empty) when the asks feed is down', () => {
  // A02-F1: with a part unread, the asks that could be read stay, marked as not all of them.
  const ask = { id: 'q1', title: 'Cut 2.0.28?', options: [{ value: 'go', label: 'Go' }] };
  assert.deepEqual(model('ws', { waiting: [ask] }, null).asks, [ask]);
  assert.deepEqual(model('ws', {}, null).asks, []);
  assert.equal(model('ws', { waiting: [], sources: { asks: { ok: false } } }, null).asks, null);
  const part = model('ws', { waiting: [ask], sources: { asks: { ok: false, why: 'decision records unreadable (damaged)' } } }, null);
  assert.deepEqual([part.asks, part.asksUnread, part.asksWhy], [[ask], true, 'decision records unreadable (damaged)']);
  const never = model('ws', { waiting: [], sources: { asks: { ok: true, absent: true } } }, null);
  assert.deepEqual([never.asks, never.asksUnread, never.asksAbsent], [[], false, true]);
});

test('fleet meta: a kept reading is marked stale with its fetch time and the error, never shown as current', () => {
  const fresh = model('ws', {}, { generated: '2026-12-15T05:00:00Z', sources: {} });
  assert.equal(fresh.fleetError, null);
  assert.equal(fresh.fleetStale, false);
  assert.equal(fresh.fleetFetchedAt, null);
  const kept = model('ws', {}, { sources: {} }, { error: 'fleet route 503', stale: true, fetchedAt: '2026-12-15T05:00:00Z' });
  assert.equal(kept.fleetError, 'fleet route 503');
  assert.equal(kept.fleetStale, true);
  assert.equal(kept.fleetFetchedAt, '2026-12-15T05:00:00Z');
});


test('A02-N7: the fleet time is the age of what the sources say, not the moment we asked', () => {
  const asked = '2026-12-15T05:00:00Z';
  const old = Date.parse('2026-12-15T03:00:00Z');
  const at = (sources) => model('ws', {}, { generated: asked, sources }).fleetAt;
  const src = (ts, value = {}) => ({ value, error: null, ts });
  assert.equal(at({ stratum: src(Date.parse(asked)), sm_status: src(Date.parse(asked), { generated: old / 1000 }) }), old);
  assert.equal(at({ stratum: src(old), sm_status: src(Date.parse(asked)) }), old);
  assert.equal(at({ stratum: { value: null, error: 'down', ts: null } }), null, 'nothing was read: no time');
});

// ---- COMP-OVERVIEW-1 fix r1 (plan 1): areas, typed links and the focus order --------------------------------------
const served = () => ({
  areas: [
    { id: '2', name: 'Bug fixes', efforts: 2, cite: 'map:2' },
    { id: '5', name: 'Compose', efforts: 1, cite: 'map:5' },
    { id: '9', name: 'Pricing', efforts: 0, cite: 'map:9' },
  ],
  efforts: [
    { id: 'feature:F-A', kind: 'feature', feature: 'F-A', area: '2', name: 'Feature A', state: 'moving', updatedAt: '2026-12-14T10:00:00Z',
      pieces: [{ id: 'F-A-1', name: 'a1', state: 'held', today: { unit: 'F-A-1' }, line: { text: 't', cites: [] }, waits: [{ text: 'quota', source: 'stamp blocked_on', cite: 'stamp:F-A-1' }] }] },
    { id: 'W-1', kind: 'wave', area: '5', name: 'Wave one', state: 'held', updatedAt: '2026-12-13T10:00:00Z',
      pieces: [{ id: 'W-1#s1', name: 's1', state: 'done', today: {} }, { id: 'W-1#s2', name: 's2', state: 'wait', today: { unit: 'U-2' } }] },
    { id: 'unit:U-9', kind: 'unit', area: '2', name: 'Lone unit', state: 'moving', updatedAt: '2026-12-15T10:00:00Z', pieces: [{ id: 'U-9', name: 'u9', state: 'moving', today: { unit: 'U-9' } }] },
    { id: 'ask:q1', kind: 'ask', area: null, name: 'Cut?', state: 'you', pieces: [] },
  ],
  edges: [
    { from: 'feature:F-A', to: 'W-1', kind: 'depends_on', label: 'needed before', cite: 'feature:W', evidence: [{ label: 'roadmap depends_on', cite: 'feature:W' }, { label: 'feature.json depends_on', cite: 'feature:W' }], fromArea: '2', toArea: '5' },
    { from: 'W-1#s1', to: 'W-1#s2', kind: 'after', label: 'comes before', cite: 'wave:W-1#s2', evidence: [{ label: 'wave step after', cite: 'wave:W-1#s2' }] },
    { from: 'W-1#s2', to: 'U-9', kind: 'waits_on', label: 'waits on', cite: 'stamp:U-9', evidence: [{ label: 'lane stamp blocked_on', cite: 'stamp:U-9' }], fromArea: '5', toArea: '2' },
    { from: 'ask:q2', to: 'W-1', kind: 'owner', label: 'waits on your answer', cite: 'ask:q2', evidence: [{ label: 'open ask', cite: 'ask:q2' }] },
  ],
  links: [{ from: 'feature:F-A', ref: 'GONE-1', kind: 'depends_on', reason: 'missing', cite: 'feature:F-A' }],
});

test('the view orders states exactly as the served model does', () => {
  assert.deepEqual(STATE_ORDER, SERVED_ORDER);
});

test('the projection keeps every link kind, label and evidence, the areas, the unresolved links and step waits', () => {
  const m = model('ws', served(), null);
  assert.equal(m.edges.length, 4);
  const dep = m.edges.find((e) => e.kind === 'depends_on');
  assert.equal(dep.label, 'needed before');
  assert.deepEqual(dep.evidence.map((x) => x.label), ['roadmap depends_on', 'feature.json depends_on']);
  assert.deepEqual([dep.fromArea, dep.toArea], ['2', '5']);
  assert.deepEqual(m.edges.map((e) => e.kind), ['depends_on', 'after', 'waits_on', 'owner']);
  assert.deepEqual(m.areas.map((a) => a.id + ':' + a.count), ['2:2', '5:1', '9:0']);
  assert.equal(m.links[0].reason, 'missing');
  const fa = m.efforts[0];
  assert.deepEqual([fa.area, fa.feature], ['2', 'F-A']);
  assert.equal(fa.pieces[0].waits[0].text, 'quota');
  assert.equal(model('ws', { ...served(), areas: null }, null).areas, null, 'an unreadable map is null, not empty');
  assert.deepEqual(model('ws', { ...served(), areas: [] }, null).areas, []);
});

test('work in focus: chosen area only, at most five, needs you > held > moving > ready > waiting > done, newest, then ID', () => {
  const mk = (id, state, updated, area = 'A') => ({ id, state, updated, area, pieces: [] });
  const efforts = [
    mk('d', 'done', '2026-12-15'), mk('w', 'wait', '2026-12-15'), mk('n', 'next', '2026-12-15'),
    mk('m-old', 'moving', '2026-12-01'), mk('m-b', 'moving', '2026-12-10'), mk('m-a', 'moving', '2026-12-10'),
    mk('h', 'held', '2026-11-01'), mk('y', 'you', null), mk('other', 'you', '2026-12-15', 'B'), mk('u', 'unknown', '2026-12-15'),
  ];
  assert.deepEqual(focusEfforts(efforts, 'A').map((e) => e.id), ['y', 'h', 'm-a', 'm-b', 'm-old']);
  assert.deepEqual(focusEfforts(efforts, 'A', 99).map((e) => e.id).slice(-3), ['w', 'd', 'u'], 'unknown sorts last');
  assert.equal(focusEfforts(efforts, '').length, 5);
  assert.equal(focusEfforts(efforts, '')[0].id, 'other', 'no area chosen: the whole workspace, same order');
});

test('all work groups by area in map order, keeps a healthy empty area, and flags an unreadable map', () => {
  const m = model('ws', served(), null);
  const groups = byArea(m.efforts, m.areas);
  assert.deepEqual(groups.map((g) => g.id + ':' + g.efforts.length), ['2:2', '5:1', '9:0', 'null:1']);
  assert.deepEqual(groups[0].efforts.map((e) => e.id), ['unit:U-9', 'feature:F-A']);
  const flat = byArea(m.efforts, null);
  assert.equal(flat.length, 1);
  assert.equal(flat[0].unavailable, true);
  assert.equal(flat[0].efforts.length, 4);
});

test('step counts keep held and waiting apart', () => {
  const m = model('ws', served(), null);
  assert.deepEqual(stepCounts(m.efforts[1]), { total: 2, you: 0, held: 0, moving: 0, next: 0, wait: 1, done: 1 });
  assert.equal(stepCounts(m.efforts[0]).held, 1);
});

test('a cross-area pair: prerequisite and downstream are followed both ways; wave order and owner holds stay apart', () => {
  const m = model('ws', served(), null);
  const g = effortGraph(m);
  assert.deepEqual(g.before.get('W-1').map((x) => x.id), ['feature:F-A'], 'feature A (area 2) is needed before wave one (area 5)');
  assert.deepEqual(g.after.get('W-1').map((x) => x.id), ['unit:U-9'], 'a step-to-step wait across efforts lifts to the efforts');
  assert.equal(g.before.get('W-1')[0].edges[0].evidence.length, 2, 'both citations survive');
  assert.deepEqual(trace(g, 'feature:F-A', 'after'), [{ id: 'W-1', depth: 1 }, { id: 'unit:U-9', depth: 2 }]);
  assert.deepEqual(trace(g, 'unit:U-9', 'before').map((x) => x.id), ['W-1', 'feature:F-A']);
  assert.equal(cyclic(g).size, 0);
  assert.deepEqual(ownerHolds(m, 'W-1').map((x) => x.cite), ['ask:q2']);
  assert.ok(![...g.before.values()].flat().some((x) => x.edges.some((e) => e.kind === 'owner' || e.kind === 'after')));
  assert.deepEqual(unresolvedOf(m, m.efforts[0]).map((l) => l.ref), ['GONE-1']);
});

test('a cycle between efforts is named and never ordered; tracing it terminates', () => {
  const base = served();
  base.edges.push({ from: 'unit:U-9', to: 'feature:F-A', kind: 'depends_on', label: 'needed before', cite: 'feature:F-A' });
  const g = effortGraph(model('ws', base, null));
  assert.deepEqual([...cyclic(g)].sort(), ['W-1', 'feature:F-A', 'unit:U-9']);
  assert.equal(trace(g, 'W-1', 'after').length, 2);
});

test('an effort path counts each directed pair once and keeps owner holds separate', () => {
  const pieces = ['a', 'b', 'c'].map(id => ({ id }));
  const graph = layout({ pieces }, [
    { from: 'a', to: 'b', kind: 'after' },
    { from: 'a', to: 'b', kind: 'depends_on' },
    { from: 'c', to: 'a', kind: 'owner' },
  ]);
  assert.deepEqual(graph.levels.map(level => level.map(n => n.id)), [['a'], ['b']]);
  assert.deepEqual(graph.nodes.get('b').parents, ['a']);
  assert.deepEqual(graph.loose.map(n => n.id), ['c']);
});

test('queue entries retain all distinct holds and leave unknown recheck times unknown', () => {
  const t = '2026-12-20T01:00:00Z';
  const ready = [{ id: 'TEST-1', lane: 'test', decision: 'blocked', since: t, blocker: 'approval',
    blockers: ['approval', 'slot', '', null] }];
  const data = model('test', { asOf: t, sources: { ledger: { ok: false } } },
    { sources: { cadence: { value: { generatedAt: t, ready } } } });
  assert.equal(data.historyAvailable, false);
  assert.deepEqual(data.queue[0].blockers, ['approval', 'slot']);
  assert.equal(data.queue[0].since, t);
  assert.equal(data.schedulerAt, t);
  assert.equal(data.nextEvaluation, null);
});

test('two initiatives count a shared step once even with repeated membership', async () => {
  const { comparisons } = await import('../src/overview/initiativePick.js');
  const [pair] = comparisons({
    trees: [{ key: 'left', members: ['A', 'B', 'B'] }, { key: 'right', members: ['B', 'C'] }],
    entries: Object.fromEntries(['A', 'B', 'C'].map(code => [code, { people: [] }])),
    pairs: [], across: [{ a: 'left', b: 'right' }],
  });
  assert.equal(pair.unique, 3);
  assert.deepEqual(pair.shared, ['B']);
});

test('a run that cannot be read leaves the held count unknown, without calling the list of work unread', () => {
  const read = name => model('ws', { sources: { [name]: { ok: false } } }, null);
  assert.deepEqual([read('stratum').heldUnread, read('stratum').effortsUnread], [true, false]);
  assert.deepEqual([read('ledger').heldUnread, read('ledger').effortsUnread], [true, true]);
  assert.equal(model('ws', { sources: { stratum: { ok: true } } }, null).heldUnread, false);
});
