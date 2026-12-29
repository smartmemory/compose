import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  appendFileSync,
  readFileSync,
  rmSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { readActivity } from '../lib/roadmap-activity.js';
import { recordLaunchEvent } from '../lib/launch-events.js';
import { readStampRows } from '../server/unit-record-routes.js';
import { reconcile, projectSummary } from '../src/components/roadmap/reader/observations.js';
const schema = JSON.parse(
  readFileSync(new URL('../docs/features/COMP-ROOM-ACCEPTANCE/observation-contract.json', import.meta.url)),
);
const ajv = new Ajv();
addFormats(ajv);
const valid = ajv.compile(schema);
const data = {
  cut: 'test-cut',
  revision: 'rev',
  workspace: 'test-ws',
  portfolio: true,
  features: [{ id: 'api:READ-1', project: 'api' }],
};
const now = Date.now(),
  at = new Date(now - 6000).toISOString();
function write(path, record) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(record));
}
function setup(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_roadmap_activity_')));
  const root = join(parent, 'test-ws');
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const events = join(root, '.compose/data/feature-events.jsonl');
  mkdirSync(dirname(events), { recursive: true });
  const read = (d = data, time = now) => {
    const result = readActivity(root, d, time);
    assert.ok(valid(result), JSON.stringify(valid.errors));
    return result;
  };
  function event(attempt) {
    const scope = {
      version: 1,
      project: 'api',
      workspace: data.workspace,
      code: 'READ-1',
      run: 'run1',
      step: 'review',
      wave: 'A',
      attempt,
      responsible: 'reviewer',
      checkAt: at,
    };
    const mark = 'test:' + attempt,
      unit = 'TEST-UNIT',
      label = 'job-' + attempt;
    const e = {
      scope,
      unit,
      label,
      session: 'test',
      mark,
      attempt: 0,
      at,
      ts: at,
      source: 'detach_job',
      tool: 'launch.failed',
      idempotency_key: 'event-' + attempt,
      exit_code: 1,
    };
    write(join(root, 'ops/units', unit, label + '.job.json'), {
      mark,
      unit,
      label,
      scope,
      session: e.session,
      cmd: 'private-data',
    });
    return e;
  }
  const flow = join(root, '.stratum/ts/flows/run1.json');
  function receipts(rows) {
    const attempts = rows.map(({ scope, unit, mark }) => ({
      attempt: scope.attempt,
      at,
      result: { roadmap: { ...scope, jobMark: mark, unit } },
    }));
    write(flow, { id: 'run1', steps: { review: { attempts } } });
  }
  return { root, events, event, read, receipts, flow };
}
test('a verified attempt exposes only recorded placement, never command text or unrelated private job details', t => {
  const { root, event, read, receipts } = setup(t);
  const first = { ...event(1), lane: 'export' };
  const second = event(2);
  const job = join(root, 'ops/units', first.unit, first.label + '.job.json');
  write(job, { ...JSON.parse(readFileSync(job)), engine: 'codex', model: 'model-a', host: 'worker-east',
    started_ts: Math.floor(now / 1000) - 60, account: 'private-account', cwd: '/private/source', report: '/private/report' });
  receipts([first, second]);
  for (const e of [first, second]) assert.equal(recordLaunchEvent(root, e).status, 'written');
  const result = read();
  const [latest, earlier] = result.rows;
  assert.deepEqual(earlier.placement, { label: 'job-1', session: 'test', engine: 'codex', model: 'model-a',
    lane: 'export', host: 'worker-east', finishedAt: at, startedAt: new Date((Math.floor(now / 1000) - 60) * 1000).toISOString() });
  assert.deepEqual(latest.placement, { label: 'job-2', session: 'test', finishedAt: at });
  assert.doesNotMatch(JSON.stringify(result), /private-|\/private\//);
  write(job, { ...JSON.parse(readFileSync(job)), mark: 'wrong-start' });
  assert.deepEqual(read().rows.map(row => row.job), [second.mark]);
});

test('replays, reversed attempts and duplicate events preserve the verified workflow attempt, separate from retries', (t) => {
  const { root, events, event, read, receipts, flow } = setup(t);
  const first = event(1),
    second = event(2);
  receipts([first, second]);
  for (const e of [second, first]) assert.equal(recordLaunchEvent(root, e).status, 'written');
  assert.equal(recordLaunchEvent(root, second).status, 'duplicate');
  assert.equal(recordLaunchEvent(root, { ...first, scope: { ...first.scope, code: 'OTHER' } }).status, 'invalid');
  assert.equal(recordLaunchEvent(root, { ...first, scope: { ...first.scope, attempt: 0 } }).status, 'invalid');
  appendFileSync(events, JSON.stringify(second) + '\n');
  const result = read();
  assert.equal(result.status, 'ok');
  assert.deepEqual(
    result.rows.map((r) => [r.attempt, r.current, r.retry]),
    [
      [2, true, 0],
      [1, false, 0],
    ],
  );
  assert.ok(!JSON.stringify(result).includes('private-data'));
  assert.equal(projectSummary(data, result, 'api').current.length, 1);
  assert.equal(projectSummary(data, result, 'other').rows.length, 0);
  assert.equal(read(data, now + 130000).status, 'stale');
  assert.equal(
    read({ ...data, execution: { assignments: [{ work: first.unit, project: 'other', code: 'OTHER' }] } }).rows
      .length,
    0,
  );
  const original = readFileSync(flow);
  unlinkSync(flow);
  assert.equal(read().status, 'unverified');
  writeFileSync(flow, original);
  assert.deepEqual(read(), result);
  appendFileSync(events, JSON.stringify({ ...second, mark: 'new' }) + '\n');
  assert.equal(read().rows.length, 1);
  assert.equal(read().rows[0].current, false);
});
test('a verified process event needs matching active Stratum and unit receipts, stale evidence never proves a running job', (t) => {
  const { read, event, flow, events } = setup(t);
  const e = event(1);
  const running = { ...e, tool: 'launch.running', pid: 123, receipt: {}, evidence_id: 'ev:checked' };
  write(flow, {
    id: 'run1',
    status: 'running',
    steps: { review: { status: 'ready', attempts: [] } },
    input: { roadmap: { ...e.scope, unit: e.unit, jobMark: e.mark } },
  });
  write(events, running);
  assert.equal(projectSummary(data, read()).running.length, 1);
  assert.equal(projectSummary(data, read(data, now + 130000)).running.length, 0);
  write(events, { ...running, evidence_id: null });
  assert.equal(read().rows.length, 0);
});
test('unknown, denied, incomplete and empty sources stay distinct, with no delayed cross-scope reads', (t) => {
  const { read, event, events } = setup(t);
  // A06-N5: a history that was never written is "nothing started", one that cannot be reached is a fault.
  assert.equal(read().status, 'empty');
  assert.equal(read().coverage, 'complete');
  writeFileSync(events, '');
  const empty = read();
  assert.equal(empty.status, 'empty');
  const old = reconcile({}, empty, data);
  assert.equal(reconcile(old, { ...empty, workspace: 'old' }, data), old);
  assert.equal(reconcile(old, { ...empty, cut: 'old' }, data), old);
  assert.equal(reconcile(old, { ...empty, status: 'failed' }, data).last, empty);
  writeFileSync(events, '{broken\n' + JSON.stringify({ ...event(1), scope: undefined }) + '\n');
  const partial = read();
  assert.equal(partial.status, 'unverified');
  assert.equal(partial.invalid, 1);
  assert.equal(partial.unverified[0].count, 1);
  unlinkSync(events);
  symlinkSync(dirname(events), events);
  assert.equal(read().status, 'denied');
  assert.deepEqual(reconcile(old, read(), data), { status: 'denied' });
});
test('duplicate unit ids across lane files stay outside the launchable index', async (t) => {
  const { root } = setup(t);
  const queuesDir = join(root, 'queues');
  for (const lane of ['a', 'b', 'c'])
    write(join(queuesDir, lane + '-units.json'), {
      units: [
        { id: 'REPEAT', state: 'ready' },
        { id: 'ONLY-' + lane, state: 'ready' },
      ],
    });
  const { byId, faults } = await readStampRows({ queuesDir });
  assert.equal(byId.has('REPEAT'), false);
  assert.equal(byId.size, 3);
  assert.deepEqual(faults, ['The work item REPEAT is filed 3 times (in a, b, c). Keep one of the entries. Until then its state is not shown.']);
});

test('verified wave joins by run, step, unit and label with separate Cadence coverage; contradictory claims stay unverified', (t) => {
  const { root, events, event, flow, read } = setup(t);
  const prev = process.env.COMPOSE_ACTIVITY_SOURCES;
  t.after(() => {
    if (prev === undefined) delete process.env.COMPOSE_ACTIVITY_SOURCES;
    else process.env.COMPOSE_ACTIVITY_SOURCES = prev;
  });
  const paths = { root, claims: join(root, 'claims'), cadence: join(root, 'cadence.json') };
  process.env.COMPOSE_ACTIVITY_SOURCES = JSON.stringify(paths);
  const e = event(1);
  e.scope.origin = 'wave';
  const { unit, label, session, mark, scope } = e;
  scope.responsible = session;
  const job = {
    unit,
    label,
    session,
    mark,
    scope,
    roadmap_id: 'READ-1',
    roadmap: { unit, roadmap_id: 'READ-1', source: 'flag' },
    brief: 'job.md',
    wave: { decision: 'pass', why: 'wave proof run1:review' },
    cadence_list: { unit, listed: true },
  };
  write(join(root, 'ops/units', unit, label + '.job.json'), job);
  write(events, e);
  const claim = { unit, label, brief: job.brief };
  const file = join(paths.claims, 'A.json');
  write(file, { wave: 'A', run_id: 'run1', claims: { review: claim } });
  write(flow, { id: 'run1', steps: { review: { attempts: [{ attempt: 1, at, result: { unit } }] } } });
  write(paths.cadence, {
    v: 1,
    readings: {
      monitors: { ok: true, as_of: now / 1000 },
      usage_watch: {
        ok: true,
        as_of: now / 1000,
        data: { accounts: { a: { state: 'closed' }, b: { state: 'no_reading' } } },
      },
    },
  });
  const r = read();
  assert.equal(r.rows[0].evidence, 'unit + Stratum wave');
  assert.equal(r.rows[0].cadenceListed, true);
  assert.equal(r.cadence.unknown, 1);
  assert.equal(r.cadence.open, 0);
  assert.equal(read(data, now + 16 * 60000).cadence.status, 'stale');
  write(file, { wave: 'A', run_id: 'run1', claims: { review: { ...claim, label: 'other' } } });
  assert.equal(read().status, 'unverified');
});

test('the replay reader publishes verified launch IDs and exact attempts only after all corroborating checks', async t => {
  const { root, event, receipts, flow, events } = setup(t);
  const { launchActivity } = await import('../lib/activity-sources.js');
  const e = event(1);
  const earlier = new Date(now - 13000).toISOString();
  const active = { ...e, tool: 'launch.running', at: earlier, ts: earlier, pid: 123, receipt: {}, evidence_id: 'ev:checked' };
  receipts([e]);
  writeFileSync(events, JSON.stringify(active) + '\n');
  const project = () => {
    const timeline = [];
    readActivity(root, data, now, undefined, null, (group, proof) => timeline.push(...launchActivity(group, proof)));
    return timeline;
  };
  const rows = project();
  assert.deepEqual(rows.map(r => [r.kind, r.at]), [['started', earlier], ['ended', at]]);
  assert.equal(rows[0].id, e.idempotency_key);
  assert.equal(rows[0].evidence, 'ev:checked');
  assert.equal(rows[0].work.project, e.scope.project);
  assert.equal(rows[0].step, e.scope.step);
  assert.equal(rows[0].job, e.mark);
  assert.equal(rows[0].attempt.revision, 1);
  assert.equal(rows[0].session, e.session);
  assert.ok(!JSON.stringify(rows).includes('private-data'));
  appendFileSync(events, JSON.stringify(active) + '\n');
  assert.deepEqual(project(), rows);
  unlinkSync(flow);
  assert.deepEqual(project(), []);
});

test('Replay warns only about an old, open launch inside the current window', async t => {
  const { root, event, events, flow, receipts } = setup(t);
  const { observedActivity } = await import('../lib/activity-sources.js');
  const e = event(1);
  const running = { ...e, tool: 'launch.running', pid: 123, receipt: {}, evidence_id: 'ev:checked' };
  writeFileSync(events, JSON.stringify(running) + '\n');
  write(flow, { id: e.scope.run, status: 'running', input: { roadmap: { ...e.scope, jobMark: e.mark, unit: e.unit } },
    steps: { review: { status: 'ready', attempts: [] } } });
  const read = (when, start, end) => observedActivity(root, { workspace: data.workspace, catalog: data,
    from: new Date(start).toISOString(), until: new Date(end).toISOString() }, when);
  const later = now + 600_000, start = now - 60_000;
  assert.equal(read(now, start, now).status, 'ok');
  assert.equal(read(later, start, later).status, 'stale');
  assert.equal(read(later, start, now).status, 'ok');
  assert.equal(read(later, now, later).status, 'empty');
  receipts([e]);
  const ended = read(later, start, later);
  assert.equal(ended.status, 'ok');
  assert.deepEqual(ended.events.map(r => r.kind), ['started', 'ended']);
});
