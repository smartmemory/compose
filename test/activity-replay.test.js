// Contract checks on the event window and its read-only projection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { projectWindow, pageWindow } from '../lib/activity-replay.js';

const load = name => JSON.parse(readFileSync(new URL('../docs/features/' + name, import.meta.url)));
const ajv = new Ajv({ strict: true, ownProperties: true });
addFormats(ajv);
ajv.addSchema(load('COMP-WORK-CONTROL-1/assignment-contract.json'));
const valid = ajv.compile(load('COMP-V21-REPLAY/replay-contract.json'));
const at = min => new Date(Date.UTC(2026, 11, 18, 0, min)).toISOString();
const subject = { workspace: 'shop', project: 'app', work: 'TEST-1' };
const attempt = { assignment: 'review', revision: 1, attempt: 'a1' };
const sent = { id: 'offer', kind: 'sent', at: at(-1), work: subject, attempt, actor: 'author',
  sender: 'author', recipient: 'reader', handoff: 'first', evidence: 'offer-id' };
const delivered = { ...sent, id: 'delivered', kind: 'delivered', actor: 'relay', at: at(0), evidence: 'delivery-id' };
const accepted = { ...sent, id: 'accepted', kind: 'accepted', actor: 'reader', at: at(1), evidence: 'accept-id' };
const source = events => ({ workspace: 'shop', readAt: at(20), coverage: 'complete', events, unverified: 0 });
const window = (rows, from = 0, until = 10) => projectWindow(source(rows), at(from), at(until));
const page = (result, offset, limit) => {
  const body = pageWindow(result, offset, limit);
  assert.ok(valid(body), ajv.errorsText(valid.errors));
  return body;
};

test('midnight keeps the earlier wait separate from events that occurred within the selected interval', () => {
  const sample = [accepted, sent, delivered, delivered];
  const before = page(window(sample, 0, 1));
  assert.deepEqual(before.events.map(e => [e.id, !!e.carried]), [['offer', true], ['delivered', false]]);
  assert.equal(before.unverified, 0);
  const during = page(window(sample, 1, 2));
  assert.deepEqual(during.events.map(e => e.kind), ['sent', 'delivered', 'accepted']);
  assert.equal(page(window(sample, 2)).status, 'empty');
  assert.equal(sent.carried, undefined);
});

test('a different project or attempt cannot clear a wait, and a contested receipt counts once', () => {
  const other = { ...accepted, work: { ...subject, project: 'web' }, id: 'other' };
  const retry = { ...accepted, attempt: { ...attempt, revision: 2 }, id: 'next' };
  const data = page(window([sent, other, retry, accepted, { ...accepted, actor: 'another' }], 2));
  assert.equal(data.coverage, 'partial');
  assert.equal(data.unverified, 1);
  assert.deepEqual(data.events.map(e => e.id), ['offer']);
});

test('stable pages never admit an observation from another workspace or a future instant', () => {
  const hidden = { ...sent, work: { ...subject, workspace: 'elsewhere' }, id: 'not-here' };
  const late = { ...sent, at: at(30), id: 'future' };
  const result = window([accepted, delivered, hidden, late, sent], -1, 40);
  const first = page(result, 0, 2);
  const rest = page(result, Number(first.next), 2);
  assert.deepEqual(first.events.concat(rest.events).map(e => e.id), ['offer', 'delivered', 'accepted']);
  assert.equal(first.revision, rest.revision);
  assert.equal(rest.next, null);
  assert.equal(first.unverified, 2);
  assert.equal(page(window([delivered, accepted, sent, sent])).revision, page(window([sent, delivered, accepted])).revision);
});

test('a hold survives a day boundary without inventing a new launch, then ends on its own progress', () => {
  const held = { id: 'wait', kind: 'held', at: at(-4), work: subject, attempt, actor: 'reader', evidence: 'hold' };
  const working = { ...held, id: 'check', at: at(3), kind: 'progress' };
  assert.deepEqual(page(window([working, held])).events.map(e => e.id), ['wait', 'check']);
  assert.deepEqual(page(window([working, held], 4)).events, []);
});

test('a launch mark leaves the queue on a verified retry start or dequeue, independent of other marks', async () => {
  const { activityAt, indexActivity } = await import('../src/overview/activityModel.js');
  const { launchActivity } = await import('../lib/activity-sources.js');
  const scope = { workspace: 'shop', project: 'app', run: 'build', attempt: 3, step: 'check', responsible: 'lead', code: 'TEST-1' };
  const launch = (tool, mark, retry, time) => {
    const job = { label: 'test-job', session: 'test-station', mark };
    const id = tool + '-' + mark + '-' + retry;
    return launchActivity([{ ...job, tool: 'launch.' + tool, scope, unit: 'TEST-1', attempt: retry, at: at(time),
      idempotency_key: id, evidence_id: id }], { job });
  };
  const prior = [...launch('refused', 'one', 0, -4), ...launch('queued', 'one', 0, -4), ...launch('queued', 'two', 0, -2)];
  const open = page(window(prior, -5)).events;
  assert.deepEqual(open.map(e => e.kind), ['held', 'queued', 'queued']);
  for (const kind of ['dequeued', 'running']) {
    const rows = [...prior, ...launch(kind, 'one', 1, 1)];
    const visible = page(window(rows)).events;
    assert.equal(visible.at(-1).kind, kind === 'running' ? 'started' : 'dequeued');
    const index = indexActivity(visible, Date.parse(at(0)), Date.parse(at(10)));
    assert.equal(activityAt(index, visible.length - 2).waits, 2);
    assert.equal(activityAt(index, visible.length - 1).waits, 1);
    assert.deepEqual(page(window(rows, 2)).events.map(r => r.job), ['two']);
  }
});

test('a verified wave does not become a lane, and later evidence cannot name an earlier lane', async () => {
  const { launchActivity } = await import('../lib/activity-sources.js');
  const scope = { workspace: 'shop', project: 'app', run: 'run-1', attempt: 1, step: 'build',
    responsible: 'owner', code: 'TEST-1', wave: 'winter' };
  const job = { mark: 'test-mark', label: 'test-job', session: 'test-seat' };
  const observation = { ...job, scope, unit: 'TEST-1', attempt: 0 };
  const request = { ...observation, tool: 'launch.requested', launched_at: at(1), idempotency_key: 'request' };
  const run = { ...observation, tool: 'launch.running', evidence_id: 'ev:1', at: at(2),
    idempotency_key: 'running', lane: 'billing' };
  const proof = { job, ended: true, at: at(3) };
  const rows = (obs, receipt = proof) => page(window(launchActivity(obs, receipt))).events;
  assert.deepEqual(rows([run, request]).map(r => [r.kind, r.wave, r.lane]), [
    ['requested', 'winter', undefined], ['started', 'winter', 'billing'], ['ended', 'winter', 'billing'],
  ]);
  assert.deepEqual(rows([{ ...run, at: at(1) }, request]).map(r => r.lane), [undefined, 'billing', 'billing']);
  const jobLane = { ...job, started_ts: Date.parse(at(2)) / 1000, lane: 'docs' };
  assert.deepEqual(rows([request], { ...proof, job: jobLane }).map(r => r.lane), [undefined, 'docs']);
  assert.deepEqual(rows([request], { ...proof, job: { ...job, lane: 'docs' } }).map(r => r.lane), [undefined, undefined]);
  assert.deepEqual(rows([run, request], { ...proof, job: jobLane }).map(r => r.lane), [undefined, undefined, undefined]);
  assert.deepEqual(rows([request, { ...run, mark: 'other' }]).map(r => r.kind), ['requested', 'ended']);
  assert.deepEqual(rows([request, { ...run, lane: 'not/an/identifier' }]).map(r => r.lane), [undefined, undefined, undefined]);
  assert.deepEqual(rows([request, { ...run, evidence_refused: ['no receipt'] }]).map(r => r.lane), [undefined, undefined]);
  assert.deepEqual(rows([request, { ...run, lane: 'billing' }], { ...proof, at: at(1) }).map(r => r.lane),
    [undefined, undefined, 'billing']);
});

test('a relaunch retires only its own earlier launch wait, including under a search or across days', async () => {
  const { launchActivity } = await import('../lib/activity-sources.js');
  const { activityAt, indexActivity } = await import('../src/overview/activityModel.js');
  const row = (tool, mark, minute, revision, step = 'build') => {
    const job = { label: revision === 1 ? 'a' : 'a-W1', session: 'worker-' + mark, mark };
    const scope = { workspace: 'shop', project: 'app', run: 'r1', step, attempt: revision, responsible: 'lead', code: 'TEST-1' };
    const id = mark + '-' + tool;
    return launchActivity([{ ...job, tool: 'launch.' + tool, at: at(minute), scope, unit: 'TEST-1', attempt: 0,
      evidence_id: 'ev:' + id, idempotency_key: id }], { job, ended: tool === 'running', at: at(minute + 1) });
  };
  const refused = row('refused', 'old', -4, 1);
  const queued = row('queued', 'old', -3, 1);
  const neighbor = row('queued', 'other', -2, 1, 'review');
  const retry = [...row('requested', 'new', 1, 2), ...row('running', 'new', 2, 2)];
  const rows = [...refused, ...queued, ...neighbor, ...retry];
  const visible = page(window(rows)).events;
  const index = indexActivity(visible, Date.parse(at(0)), Date.parse(at(10)));
  assert.deepEqual(activityAt(index, 1).waiting.map(e => e.job), ['old', 'other']);
  assert.deepEqual(activityAt(index, 2).waiting.map(e => e.job), ['other']);
  assert.equal(activityAt(index, 4, 'worker-old').waits, 0);
  assert.deepEqual(page(window(rows, 4)).events.map(e => e.job), ['other']);
  for (const earlier of [refused, queued]) {
    const full = [...earlier, ...retry];
    assert.deepEqual(page(window(full, -5)).events.map(e => e.kind), [earlier[0].kind, 'requested', 'started', 'ended']);
    const late = page(projectWindow({ ...source(full), readAt: at(2880) }, at(2820), at(2880)));
    assert.equal(late.status, 'empty');
    assert.deepEqual(late.events, []);
  }
});

test('only a queued launch waits, through the retry queue deadline at the selected instant', async () => {
  const { launchActivity } = await import('../lib/activity-sources.js');
  const { retryQueue } = await import('../lib/launch-events.js');
  const { activityAt, indexActivity } = await import('../src/overview/activityModel.js');
  const job = { label: 'job', session: 'worker', mark: 'old' };
  const scope = { workspace: 'shop', project: 'app', run: 'r', step: 'build', attempt: 1, responsible: 'lead', code: 'TEST-1' };
  const base = { ...job, scope, unit: 'TEST-1', attempt: 0, at: at(0), idempotency_key: 'launch' };
  for (const observation of [{ ...base, tool: 'launch.refused' }, { ...base, tool: 'launch.queued', frees_at: null },
    { ...base, tool: 'launch.queued', frees_at: at(60) }]) {
    const rows = launchActivity([observation], { job });
    const index = indexActivity(rows, Date.parse(at(0)), Date.parse(at(600)));
    for (const min of [1, 360, 361, 420, 421]) {
      const point = Date.parse(at(min));
      const count = retryQueue([observation], point).count;
      const data = page(projectWindow({ ...source(rows), readAt: at(600) }, at(min), at(600)));
      assert.equal(data.events.length, count, observation.tool + ' carried at ' + min);
      assert.equal(activityAt(index, 0, '', point).waits, count, observation.tool + ' live at ' + min);
    }
  }
});
