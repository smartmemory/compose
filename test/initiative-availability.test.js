/**
 * initiative-availability.test.js (COMP-INITIATIVE-PATHS): the one rule for "can start together now", and what a link's
 * initiative, target and step mean. Pure functions over invented readings.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availability, capacityFor, capacityLine, CURRENT_MS, readyGroup, roomFacts, afterRelease, slotFacts, startBound, startWords, MORE_JOBS } from '../src/overview/initiativeAvailability.js';
import { choicesFor, lanesOf, resolvePick } from '../src/overview/initiativePick.js';

const NOW = Date.parse('2030-01-01T12:00:00Z');
const at = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();

const step = (code, over = {}) => ({
  code, kind: 'open', waits: [], people: [], overlaps: [], scope: { files: ['repo/' + code], reason: null }, start: { answer: 'candidate', reasons: [] }, ...over,
});
const pair = (a, b, verdict = 'independent') => ({ a, b, verdict });
function reading(steps, pairs, over = {}) {
  return {
    observedAt: at(1), complete: true, entries: Object.fromEntries(steps.map((s) => [s.code, s])), pairs,
    together: { sets: [steps.map((s) => s.code)] }, ...over,
  };
}
const two = (a = {}, b = {}, over = {}) => reading([step('A-1', a), step('B-1', b)], [pair('A-1', 'B-1')], over);

const seat = (id, left = 50, status = 'active') => ({ id, name: id, status, fiveH: { left, observedAt:at(1), resetsAt:at(-10) }, sevenD: { left, observedAt:at(1), resetsAt:at(-60) } });
const room = (over = {}) => ({
  seats: [seat('s1'), seat('s2')], times: { seats: { at: at(1) }, slots: { at: at(1) } }, active: 1, max: 4, agents: [{ session: 'x' }],
  admission: {at:at(1),maxStarts:2,seats:['s1','s2']},
  slots: [{ id: 'k1', seat: 's1', free: !(over.active >= 4) }, { id: 'k2', seat: 's2', free: !(over.active >= 3) }], ...over,
});
const ask = (r, data = room(), over = {}) => availability(r, data, { now: NOW, ...over });

// ---- 1. A confirmed group ---------------------------------------------------------------------------------------------
test('two clear steps with known separate files and a free slot each on seats with quota are confirmed', () => {
  const answer = ask(two());
  assert.equal(answer.confirmed, true);
  assert.deepEqual(answer.group, ['A-1', 'B-1']);
  assert.equal(answer.reason, null);
});

// ---- 2. Capacity ------------------------------------------------------------------------------------------------------
test('every capacity gap keeps the group unconfirmed and says which gap it is', () => {
  const cases = [
    ['one free slot for two steps', { active: 3, agents: [1, 2, 3] }, 'none', /Only 1 of 4 slots free/],
    ['every slot in use', { active: 4, agents: [1, 2, 3, 4] }, 'none', /All 4 slots are in use/],
    ['more jobs than slots (A06-N2)', { active: 5, agents: [1, 2, 3, 4, 5] }, 'none', /^5 of 4 slots are in use, so no slot is free$/],
    ['two free slots, one on a spent seat', { seats: [seat('s1'), seat('s2', 0)] }, 'none', /Only 1 free slots on seats with quota/],
    ['one slot listed twice is one slot', { slots: [{ id: 'k1', seat: 's1', free: true }, { id: 'k1', seat: 's1', free: true }] }, 'none', /Only 1 free/],
    ['no seat has quota', { seats: [seat('s1', 0)] }, 'none', /No seat has quota left/],
    ['quota not read', { seats: [{ id: 's1', name: 's1', status: 'active' }] }, 'unconfirmed', /s1 · 5h · unavailable/],
    ['a seat with an uncertain status', { seats: [seat('s1', 50, 'uncertain'), seat('s2')] }, 'unconfirmed', /status uncertain/],
    ['no seat reader', { seats: null }, 'unconfirmed', /No active seat/],
    ['seats read too long ago', { times: { seats: { at: at(60) }, slots: { at: at(1) } } }, 'unconfirmed', /Seat reading is out of date/],
    ['slots marked stale', { fleetStale: true }, 'unconfirmed', /Slot reading is out of date/],
    ['slots unavailable', { times: { seats: { at: at(1) }, slots: { error: 'HTTP 503' } } }, 'unconfirmed', /^Slot reading unavailable$/],
    ['the slot count and the job list disagree', { agents: [] }, 'unconfirmed', /disagree/],
    ['slots not tied to a seat', { slots: undefined }, 'unconfirmed', /which seat/],
  ];
  for (const [name, over, state, text] of cases) {
    const answer = ask(two(), room(over));
    assert.equal(answer.confirmed, false, name);
    assert.equal(answer.capacity.state, state, name);
    assert.match(answer.capacity.text, text, name);
    assert.deepEqual(answer.group, ['A-1', 'B-1'], name + ': the group itself is still named');
    assert.equal(answer.reason, state === 'none' ? answer.capacity.text : 'Capacity unconfirmed', name);
    assert.deepEqual(answer.capacity.facts, [], name + ': nothing is said twice');
  }
  assert.equal(capacityFor(2, undefined, NOW).state, 'unconfirmed');
});

test('no free slot is a plain no, whatever is not known about the seats', () => {
  const busy = { active: 4, agents: [1, 2, 3, 4], slots: undefined };
  for (const [name, over] of [['no seat per slot', {}], ['no seat reading', { seats: undefined }], ['an old seat reading', { times: { seats: { at: at(60) }, slots: { at: at(1) } } }]])
    for (const size of [1, 2]) assert.equal(capacityLine(capacityFor(size, room({ ...busy, ...over }), NOW)), 'All 4 slots are in use.', name);
  assert.match(capacityLine(capacityFor(1, room({ ...busy, times: { seats: { at: at(1) }, slots: { at: at(60) } } }), NOW)), /^Unconfirmed\. /, 'an old slot reading says nothing');
});

test('without a seat-to-slot match capacity is never confirmed, and each known shortfall is its own fact', () => {
  const busy = { active: 4, agents: [1, 2, 3, 4] };
  const tight = { active: 3, agents: [1, 2, 3] };
  const spentSeats = { seats: [seat('s1', 0), seat('s2', 0)] };
  const old = { at: at(60) };
  const cases = [
    ['enough slots and quota', {}, []],
    ['too few slots', tight, ['Only 1 of 4 slots free']],
    ['every seat spent', spentSeats, ['No seat has quota left']],
    ['both', { ...tight, ...spentSeats }, ['No seat has quota left', 'Only 1 of 4 slots free']],
    ['seats spent in an old reading', { ...tight, ...spentSeats, times: { seats: old, slots: { at: at(1) } } }, ['Only 1 of 4 slots free']],
    ['slots short in an old reading', { ...busy, ...spentSeats, times: { seats: { at: at(1) }, slots: old } }, ['No seat has quota left']],
  ];
  for (const [name, over, facts] of cases) {
    const { confirmed, capacity, reason } = ask(two(), room({ ...over, slots: undefined }));
    assert.equal(confirmed, false, name);
    assert.equal(capacity.state, 'unconfirmed', name);
    assert.deepEqual(capacity.facts, facts, name);
    assert.equal(reason, ['Capacity unconfirmed', ...facts].join('. '), name);
    const line = capacityLine(capacity);
    assert.match(line, /^Unconfirmed\. /, name);
    for (const fact of facts) assert.ok(line.includes(fact), name);
  }
});

test('a missing, empty or seatless slot list is unconfirmed with each known shortfall beside it; a list that names seats decides', () => {
  const busy = { active: 4, agents: [1, 2, 3, 4] };
  const tight = { active: 3, agents: [1, 2, 3] };
  const spentSeats = { seats: [seat('s1', 0), seat('s2', 0)] };
  const free = (over) => ({ id: 'k1', free: true, ...over });
  const lists = {
    missing: undefined, 'not a list': {}, empty: [], 'no seat': [free(), free({ id: 'k2' })], 'a blank seat': [free({ seat: ' ' }), free({ id: 'k2', seat: null })],
    'no slot id': [{ seat: 's1', free: true }, { seat: 's2', free: true }], 'one slot of two has no seat': [free({ seat: 's1' }), free({ id: 'k2' })], 'an empty row': [null],
  };
  for (const [name, slots] of Object.entries(lists)) {
    for (const [over, facts] of [[{}, []], [tight, ['Only 1 of 4 slots free']], [spentSeats, ['No seat has quota left']], [{ ...tight, ...spentSeats }, ['No seat has quota left', 'Only 1 of 4 slots free']]]) {
      const { confirmed, capacity, reason } = ask(two(), room({ ...over, slots }));
      assert.deepEqual([confirmed, capacity.state, capacity.facts], [false, 'unconfirmed', facts], name);
      assert.match(capacity.text, /which seat each free slot is on/, name);
      assert.equal(reason, ['Capacity unconfirmed', ...facts].join('. '), name);
    }
  }
  assert.equal(ask(two()).capacity.state, 'free');
  assert.equal(ask(two(), room(busy)).capacity.state, 'none');
  assert.equal(ask(two(), room({ slots: [free({ seat: 's1' }), { id: 'k2', seat: 's2', free: false }] })).capacity.text, 'Only 1 free slots on seats with quota');
});

test('ready steps kept apart by a link that is not confirmed say so', () => {
  const unproven = (a, b) => reading([step('A-1'), step('B-1')], [pair('A-1', 'B-1', 'not confirmed')], { together: { sets: [], unconfirmed: [{ a, b, why: 'x' }] } });
  assert.equal(ask(unproven('A-1', 'B-1')).reason, 'Ready steps have links that are not confirmed');
  assert.equal(ask(unproven('A-1', 'C-1')).reason, 'Ready steps overlap or have no recorded link');
});

// ---- 3. The group -----------------------------------------------------------------------------------------------------
test('a person both steps need, an unavailable person, and a pair that is not independent keep steps apart', () => {
  const needs = (person, more = {}) => ({ people: [{ person, ...more }] });
  assert.deepEqual(readyGroup(two(needs('R'), needs('R'))), []);
  assert.equal(ask(two(needs('R'), needs('R'))).reason, 'The same people are needed');
  assert.deepEqual(readyGroup(two(needs('R'), needs('S'))), ['A-1', 'B-1']);
  assert.deepEqual(readyGroup(two(needs('R', { unavailable: true }))), []);
  for (const verdict of ['dependent', 'no recorded link', 'disputed']) {
    assert.deepEqual(readyGroup(reading([step('A-1'), step('B-1')], [pair('A-1', 'B-1', verdict)])), [], verdict);
  }
});

test('an open owner decision is the reason given; a hold for a later slice is not one', () => {
  const held = { people: [{ kind: 'hold', blocks: true }], start: { answer: 'blocked', reasons: [{ kind: 'people', text: 'owner decision needed' }] } };
  assert.equal(ask(two(held, held)).reason, 'Decision or hold open');
  assert.equal(ask(two({ people: [{ kind: 'reviewer', blocks: false, later: 'slice 2' }] })).confirmed, true);
});

test('an old, failed or incomplete graph reading never confirms a group', () => {
  assert.equal(ask(two({}, {}, { observedAt: new Date(NOW - CURRENT_MS - 1).toISOString() })).reason, 'Reading out of date');
  assert.equal(ask(two(), room(), { error: 'HTTP 500' }).reason, 'Reading out of date');
  assert.equal(ask(two({}, {}, { complete: false })).reason, 'Some sources could not be read');
  assert.equal(ask(two({}, {}, { observedAt: 'no time' })).confirmed, false);
});

test('only steps of the target shown are offered as its group', () => {
  assert.deepEqual(readyGroup(two(), ['A-1']), []);
});

// ---- 4. What a link means ---------------------------------------------------------------------------------------------
const tree = (key, targets, members) => ({ key, name: 'The ' + key, defaultTarget: targets[0]?.key ?? null, targets, members });
const target = (key, scope) => ({ key, end: key, name: key, scope });
const trees = {
  entries: Object.fromEntries(['X-1', 'X-2', 'X-3', 'Y-1'].map((c) => [c, step(c)])),
  trees: [tree('x', [target('X-1', ['X-1', 'X-2'])], ['X-1', 'X-2', 'X-3']), tree('y', [target('Y-1', ['Y-1'])], ['Y-1', 'X-2'])],
};
const pick = (initiative, t = null, s = null) => ({ initiative, target: t, step: s });

test('an initiative opens on its usual target; all initiatives open with none picked', () => {
  assert.equal(resolvePick(trees, pick('x')).target.key, 'X-1');
  assert.equal(resolvePick(trees, pick('all')).target, null);
  assert.equal(resolvePick(trees, pick('all')).trees.length, 2);
});

test('a link to something that is not there says so and never shows another target under its name', () => {
  const gone = resolvePick(trees, pick('x', 'Y-1'));
  assert.equal(gone.target, null);
  assert.match(gone.mismatch.join(), /No target "Y-1" in The x/);
  assert.match(resolvePick(trees, pick('z')).mismatch.join(), /No initiative "z"/);
  assert.match(resolvePick(trees, pick('y', null, 'X-3')).mismatch.join(), /"X-3" is not a step of The y/);
});

test('a feature opens as the target it is, else as a step in each initiative that holds it, with no target when none holds it', () => {
  assert.deepEqual(choicesFor(trees, 'X-1').map((c) => c.pick), [pick('x', 'X-1')]);
  assert.deepEqual(choicesFor(trees, 'X-2').map((c) => c.pick), [pick('x', 'X-1', 'X-2'), pick('y', null, 'X-2')]);
  assert.deepEqual(choicesFor(trees, 'X-3').map((c) => c.pick), [pick('x', null, 'X-3')]);
  assert.deepEqual(choicesFor(trees, 'NONE-1'), []);
});

test('steps outside the target, and running work outside the initiative, are kept apart but listed', () => {
  const r = { ...trees, running: ['Y-1'], entries: { ...trees.entries, 'Y-1': step('Y-1', { kind: 'running' }) } };
  const shown = resolvePick(r, pick('x'));
  const { lanes, other } = lanesOf(r, shown.trees, shown.target);
  assert.deepEqual(lanes.flatMap((l) => l.steps.map((s) => s.code)), ['X-1', 'X-2']);
  assert.deepEqual(other.map((s) => s.code), ['X-3', 'Y-1']);
});

test('a recent summary cannot revive a stale or expired quota reading, even for a mapped slot', async () => {
  const { seatRows } = await import('../server/usage-routes.js');
  const { seatOf } = await import('../lib/efforts-sources.js');
  const current = { used_pct: 20, status: 'ok', source_age_s: 12, resets_at: NOW / 1000 + 3600 };
  for (const [over,expected] of [
    [{},'free'], [{source_age_s:-1},'unconfirmed'], [{source_age_s:-30},'unconfirmed'],
    [{resets_at:null},'unconfirmed'], [{resets_at:'bad'},'unconfirmed'],
    [{stream:{used_pct:95,resets_at:current.resets_at,reading_ts:NOW/1000,source:'job-stream'}},'unconfirmed'], [{used_pct:-1},'unconfirmed'], [{used_pct:101},'unconfirmed'], [{source_age_s:1e19},'unconfirmed'], [{old:true},'unconfirmed'], [{status:'expired'},'unconfirmed'], [{source_age_s:null},'unconfirmed'],
    [{source_age_s:601},'unconfirmed'], [{source_age_s:-120},'unconfirmed'], [{resets_at:NOW/1000},'unconfirmed']
  ]) {
    const [account] = seatRows({generated_at:NOW/1000,accounts:[{
      id:'s1',status:'ok',windows:{'5h':{...current,...over},'7d':current}
    }]});
    assert.equal(account.seven_d.observed_at,at(0.2));
    assert.equal(capacityFor(2,room({seats:[seatOf(account),seat('s2')]}),NOW).state,expected);
  }
});

test('future snapshots, conflicting slot assignments and duplicate seat ids cannot establish usable capacity',()=>{
  const base=room()
  for(const over of [
    {times:{...base.times,seats:{at:at(-10)}}},
    {slots:[...base.slots,{id:'k1',seat:'s1',free:false}]},
    {slots:[...base.slots,{id:'k1',seat:'s2',free:true}]},
    {seats:[...base.seats,seat('s1',0)]},
    {max:3,slots:[...base.slots,{id:'extra',seat:'s3',free:true}]},
    {max:0}, {active:-1},
  ])assert.notEqual(capacityFor(2,room(over),NOW).state,'free')
});

test('fresh occupancy is insufficient without actual admission and distinct eligible accounts', async () => {
  const {slotEvidence}=await import('../src/overview/initiativeAvailability.js');
  const {seatOf}=await import('../lib/efforts-sources.js');
  const base=room();
  const contradiction=room({active:0,max:2,agents:[],slots:[...base.slots,{id:'k3',free:false,seat:'s3'}]});
  assert.equal(slotEvidence(contradiction,NOW).free,null);
  assert.equal(capacityFor(2,contradiction,NOW).state,'unconfirmed');
  const future=room({times:{...base.times, slots:{at:at(-1)}}});
  assert.equal(slotEvidence(future,NOW).free,null);
  const reserved=seatOf({id:'s1',status:'ok',reserved:true});
  for (const over of [
    {seats:[reserved,seat('s2')]},
    {seats:[{...seat('s1'),fiveH:{left:50}},seat('s2')]},
    {seats:[seat('s1',2),seat('s2',2)],admission:null},
    {admission:null},
    {admission:{...base.admission,maxStarts:1}},
    {admission:{...base.admission,at:at(60)}},
    {slots:base.slots.map(slot=>({...slot,seat:'s1'}))},
  ]) {
    const answer=ask(two(),room(over));
    assert.equal(answer.confirmed,false);
    assert.equal(answer.capacity.state,'unconfirmed');
  }
});

test('a future graph reading cannot justify a start even with fresh seat data', () => {
  const answer = ask(two({}, {}, { observedAt: at(-1) }));
  assert.equal(answer.confirmed, false);
  assert.equal(answer.reason, 'Reading out of date');
});

test('shared steps count once and stay traceable to both initiatives', async () => {
  const { comparisons } = await import('../src/overview/initiativePick.js');
  const trees = [{ key: 'a', members: ['A-1', 'B-1'] }, { key: 'b', members: ['B-1', 'C-1'] }];
  const doc = reading([step('A-1'), step('B-1'), step('C-1')], [], { trees, running: [], across: [{ a: 'a', b: 'b' }] });
  const [row] = comparisons(doc);
  assert.equal(row.unique, 3);
  assert.deepEqual(row.shared, ['B-1']);
  assert.equal(lanesOf(doc, trees).lanes.flatMap(l => l.steps).length, 3);
});

test('a full detached Claude pool says nothing about a Codex or unidentified seat', () => {
  const data = room({ slotScope: 'detached-claude', active: 4, agents: [1, 2, 3, 4], seats: [
    { ...seat('s1'), vendor: 'codex' }, { ...seat('s2'), vendor: 'claude' }, seat('other'),
  ] });
  assert.deepEqual(roomFacts(data, NOW).open, ['s2']);
  assert.match(capacityLine(capacityFor(1, data, NOW)), /^Detached Claude jobs · All 4 slots are in use/);
  const bound = startBound(slotFacts(data, NOW));
  assert.match(startWords(bound, MORE_JOBS), /^Detached Claude jobs · 0 more jobs can start now/);
  for (const id of ['s1', 'other']) {
    const answer = afterRelease(id, { fiveH: 10, sevenD: 10 }, data, NOW);
    assert.equal(answer.answer, 'yes');
    assert.equal(answer.slots.free, null);
    assert.match(answer.slots.why, /detached Claude jobs only/);
  }
  assert.equal(afterRelease('s2', { fiveH: 10, sevenD: 10 }, data, NOW).slots.free, 0);
  const available = room({ ...data, active: 1, agents: [1], slots: [{ id: 'one', seat: 's1', free: true }] });
  assert.equal(capacityFor(1, available, NOW).state, 'unconfirmed');
  assert.equal(roomFacts({ ...data, seats: [seat('other')] }, NOW), null);
});
