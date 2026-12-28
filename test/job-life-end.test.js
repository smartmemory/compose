/**
 * How the job of an open unit came to its end (C9-G08-1): one rule for a job a person stopped, one that failed, one that ended,
 * and a worker that died without a word. The job record and the job registry are read, then the program list, never the time.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildUnitIndex } from '../lib/unit-index.js';
import { buildRibbon } from '../lib/ribbon-feed.js';
import { buildLookData, currentStep, stateText } from '../src/components/cockpit/ops/lookData.js';

const at = (s) => Date.parse('2026-10-31T' + s + 'Z');
const NOW = at('12:00:00');
const ROW = { title: 'T', state: 'author', ready_at: '2026-10-31T08:59:00Z', dispatched_at: '2026-10-31T09:00:00Z' };
const PID = 4008;
const job = (o = {}) => ({ id: 'quiet', kind: 'detached', op: 'add', pid: PID, pid_start: at('09:00:02') / 1000, mark: 'quiet:x', ts: '2026-10-31T09:00:03Z', ...o });
const alive = (o = {}) => ({ pid: PID, group: PID, started: at('09:00:02') / 1000, command: 'worker', ...o });

/** One unit U1 with its job records, exits and registry rows; `programs` is the program list (null: it cannot be read). */
async function world({ row = {}, records = {}, exits = {}, registry = [], programs = [], log = null }, check) {
  const root = mkdtempSync(join(tmpdir(), 'job-end-'));
  const said = [];
  try {
    const folder = join(root, 'units', 'U1');
    for (const d of ['queues', 'units/U1', 'jobs']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'queues', 'x-units.json'), JSON.stringify({ units: { U1: { ...ROW, ...row } } }));
    for (const [n, r] of Object.entries(records)) writeFileSync(join(folder, n + '.job.json'), JSON.stringify({ label: n, ...r }));
    for (const [n, r] of Object.entries(exits)) writeFileSync(join(folder, n + '.exit'), r);
    const logFile = join(folder, 'quiet.log');
    if (log) { writeFileSync(logFile, 'x'); utimesSync(logFile, log / 1000, log / 1000); }
    writeFileSync(join(root, 'jobs', 's.jsonl'), registry.map((r) => JSON.stringify(r.op === 'add' ? { report: join(folder, 'report.md'), log: logFile, ...r } : r)).join('\n') + '\n{"op":"ad');
    const index = await buildUnitIndex({ queuesDir: join(root, 'queues'), unitsDir: join(root, 'units'), jobsDir: join(root, 'jobs'), programs: () => programs, now: NOW, withEvents: true, warn: (t) => said.push(t) });
    check(index.units[0], said);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

describe('the end of a job nobody stamped', () => {
  const end = (e, t) => (u) => assert.deepEqual(u.jobEnd, e && { end: e, at: new Date(at(t)).toISOString() });
  const record = { pid: PID, mark: 'quiet:x', started_ts: at('09:00:02') / 1000 };
  // [name, world, check]
  const ROWS = [
    ['same unit code elsewhere does not end this project’s work', { registry: [
      job({ report: '/another-project/units/U1/report.md' }),
      { op: 'done', id: 'quiet', outcome: 'failed', ts: at('10:10:00') / 1000 },
    ] }, end(undefined)],
    ['an unrelated live job cannot hide the local result', {
      records: { first: record }, exits: { first: '0 ' + at('10:00:00') / 1000 },
      registry: [job({ report: '/another-project/units/U1/report.md' })], programs: [alive()],
    }, end('ended', '10:00:00')],
    ['in the registry alone, its program gone: lost, at its last sign of life', { registry: [job()], log: at('09:40:00') }, end('lost', '09:40:00')],
    ['in the registry alone, never wrote a log: lost, at its start', { registry: [job()] }, end('lost', '09:00:02')],
    ['another program took over its number: lost', { registry: [job()], programs: [alive({ started: at('11:00:00') / 1000 })] }, end('lost', '09:00:02')],
    ['its program runs: no end', { registry: [job()], programs: [alive()] }, end(undefined)],
    ['its program runs without leading a group: no end', { registry: [job()], programs: [alive({ group: 1 })] }, end(undefined)],
    ['no start time recorded, the program is older than the entry: no end', { registry: [job({ pid_start: undefined })], programs: [alive({ started: at('08:58:00') / 1000 })] }, end(undefined)],
    ['a record without a last word, its program gone: lost', { records: { quiet: record } }, end('lost', '09:00:02')],
    ['a record and its registry entry are one job', { records: { quiet: record }, exits: { quiet: 'stopped ' + at('10:00:00') / 1000 }, registry: [job()] }, end('stopped', '10:00:00')],
    ['a stopped job while a second one still runs: no end', { records: { first: { ...record, pid: 7, mark: 'first:x' } }, exits: { first: 'stopped ' + at('10:00:00') / 1000 }, registry: [job()], programs: [alive()] }, end(undefined)],
    ['a stopped job and a later one whose program is on another computer: not known, no end', { records: { first: record }, exits: { first: '0 ' + at('10:00:00') / 1000 }, registry: [job({ id: 'far', host: 'od9', pid_start: undefined })] }, end(undefined)],
    ['closed in the registry: ended', { registry: [job(), { op: 'done', id: 'quiet', ts: at('10:10:00') / 1000 }] }, end('ended', '10:10:00')],
    ['closed in the registry as failed: failed', { registry: [job(), { op: 'done', id: 'quiet', outcome: 'failed', ts: at('10:10:00') / 1000 }] }, end('failed', '10:10:00')],
    ['a job of an earlier start of the unit says nothing about this one', { registry: [job({ pid_start: at('07:00:00') / 1000, ts: '2026-10-31T07:00:01Z' })] }, end(undefined)],
    ['the author is done and nothing was started after it: no end', { row: { author_done_at: '2026-10-31T09:30:00Z' }, registry: [job()] }, end(undefined)],
    ['a review was started and its worker died: lost', { row: { author_done_at: '2026-10-31T09:30:00Z', reviews: [{ dispatched_at: '2026-10-31T10:00:00Z' }] }, registry: [job({ pid_start: at('10:00:01') / 1000 })] }, end('lost', '10:00:01')],
    ['a review that is done: no end', { row: { author_done_at: '2026-10-31T09:30:00Z', reviews: [{ dispatched_at: '2026-10-31T10:00:00Z', at: '2026-10-31T11:00:00Z' }] }, registry: [job({ pid_start: at('10:00:01') / 1000 })] }, end(undefined)],
  ];
  for (const [name, w, check] of ROWS) it(name, () => world(w, check));

  it('a program list that cannot be read is said, and is no end', () => world({ registry: [job()], programs: null }, (u, said) => {
    assert.equal(u.jobEnd, undefined);
    assert.match(said.join('\n'), /program list.*cannot be read/);
  }));
});

describe('a unit nobody works on is not running, whatever its lane state says (C9-G08-5)', () => {
  const DONE = { author_done_at: '2026-10-31T09:30:00Z' };
  const REVIEWED = { ...DONE, reviews: [{ dispatched_at: '2026-10-31T10:00:00Z', at: '2026-10-31T11:00:00Z' }] };
  const lookOf = (u) => buildLookData({ units: [u], coverage: {} }, { now: NOW, offsetMin: 0 }).days.flatMap((d) => [...d.items, ...d.quiet]).find((i) => i.id === 'U1');
  // [name, row, Flow and Board: state, words, what Lanes draws up to now]
  const ROWS = [
    ['the author is done and no review was started', { state: 'author_done', ...DONE }, 'waiting', 'waiting on review', 'waiting on review'],
    ['the same with the lane state "review"', { state: 'review', ...DONE }, 'waiting', 'waiting on review', 'waiting on review'],
    ['the review is done and nothing was started after it', { state: 'review', ...REVIEWED }, 'waiting', 'waiting on the gate', 'waiting on the gate'],
    ['a fix is named, but no fix job was started', { state: 'fix', ...REVIEWED }, 'waiting', 'waiting on the gate', 'waiting on the gate'],
    ['a review runs', { state: 'review', ...DONE, reviews: [{ dispatched_at: '2026-10-31T10:00:00Z' }] }, 'running', 'running (review)', 'review on'],
    ['a fix job runs', { state: 'fix', ...REVIEWED, fix_runs: [{ dispatched_at: '2026-10-31T11:30:00Z' }] }, 'running', 'running (fix)', 'fix round on'],
    ['the author runs', { state: 'author' }, 'running', 'running (author)', 'authoring on'],
  ];
  for (const [name, row, state, words, lanes] of ROWS) it(name, () => world({ row }, (u) => {
    const item = lookOf(u);
    assert.deepEqual([item.state, stateText(item)], [state, words]);
    const spans = buildRibbon({ units: [u], from: at('00:00:00'), to: at('12:00:00'), now: NOW }).lanes.find((x) => x.lane === u.lane).spans;
    assert.match(spans.sort((a, b) => Date.parse(a.end) - Date.parse(b.end)).at(-1).why, new RegExp('^' + lanes));
  }));
});

describe('a worker that died is nowhere shown as working', () => {
  const dead = (check) => world({ registry: [job()], log: at('09:40:00') }, check);
  it('Lanes: nothing runs, and the last job is named with its end', () => dead((u) => {
    const r = buildRibbon({ units: [u], from: at('00:00:00'), to: at('23:00:00'), now: NOW });
    const l = r.lanes.find((x) => x.lane === u.lane);
    assert.equal(l.current, null);
    assert.equal(l.lastEnd.how, 'ended without a result');
    assert.doesNotMatch(l.spans.map((s) => s.why).join(), /still running|undefined/);
  }));
  it('Flow and Board: it stands among the stuck ones', () => dead((u) => {
    assert.equal(currentStep(u), 'lost');
    const item = buildLookData({ units: [u], coverage: {} }, { now: NOW, offsetMin: 0 }).days.flatMap((d) => [...d.items, ...d.quiet]).find((i) => i.id === 'U1');
    assert.deepEqual([item.state, item.zone], ['lost', 'stuck']);
  }));
  it('Flow and Board: a review whose worker died is stuck too, not "review"', () => world({ row: { author_done_at: '2026-10-31T09:30:00Z', reviews: [{ dispatched_at: '2026-10-31T10:00:00Z' }] }, registry: [job({ pid_start: at('10:00:01') / 1000 })] },
    (u) => assert.equal(currentStep(u), 'lost')));
});
