/** launch-outcome.test.js: the roadmap knows that its work runs, and afterwards how it ended. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { launchWorld } from './helpers/launch-world.js';
import { readActivity } from '../lib/roadmap-activity.js';
import * as dispatch from '../lib/roadmap-dispatch.js';
import * as reading from '../src/components/roadmap/reader/observations.js';

const label = (args) => args[args.indexOf('--label') + 1];

test('the list of starts carries what became of each one', async (t) => {
  const w = await launchWorld(t);
  assert.equal((await w.launch(await w.preview())).status, 200);
  w.queue('RD1-A', { state: 'authoring', dispatched_at: 'x', title: 'Unit', roadmap_id: 'RD-1' });
  const read = async () => {
    const { body } = await w.get('/api/roadmap/execution');
    assert.ok(body.outcomes, 'the answer says what became of each start');
    return dispatch.outcomeWords(body.outcomes[body.receipts[0].request]);
  };
  const job = label(w.calls[0]);
  w.job('RD1-A', job);
  w.programs = [{ pid: 4242, group: 4242, started: Date.now() / 1000, command: 'bash' }];
  assert.equal(await read(), 'The job runs now.');
  w.programs = [];
  for (const [exit, words] of [['0', 'The job has ended.'], ['1', 'The job ended with an error.'], ['stopped', 'The job was stopped.']]) {
    w.job('RD1-A', job, { exit });
    assert.equal(await read(), words);
  }
  assert.equal(dispatch.outcomeWords({ state: 'unproven' }), null);
});

test('a job seen at work reads running long after its last event, and only then', async (t) => {
  const w = await launchWorld(t);
  const began = Date.now() - 100 * 60_000;
  const mark = 'rd1:abc';
  const roadmap = { source: 'row', unit: 'RD1-A', roadmap_id: 'RD-1' };
  const scope = { version: 1, workspace: 'desk', project: 'app', code: 'RD-1', origin: 'ops', run: createHash('sha256').update(mark).digest('hex'),
    step: 'launch', attempt: 1, responsible: 'print', checkAt: new Date(began + 900_000).toISOString() };
  w.write('smart-memory-ops/units/RD1-A/rd1.job.json', { label: 'rd1', mark, pid: 4242, started_ts: began / 1000, session: 'print', unit: 'RD1-A', roadmap_id: 'RD-1', roadmap, scope });
  const at = new Date(began).toISOString();
  w.write('.compose/data/feature-events.jsonl', JSON.stringify({ scope, unit: 'RD1-A', label: 'rd1', session: 'print', mark, attempt: 0, at, launched_at: at, ts: at,
    source: 'detach_job', tool: 'launch.requested', idempotency_key: 'k1', engine: 'claude', model: null, pid: 4242, brief: '/b.md', report: '/r.md' }) + '\n');
  const data = { cut: 'c', revision: 'r', workspace: 'desk', portfolio: true, features: [{ id: 'app:RD-1', project: 'app' }] };
  const read = (programs) => readActivity(w.root, data, Date.now(), undefined, programs);
  const here = read([{ pid: 4242, group: 4242, started: began / 1000, command: 'bash' }]);
  assert.deepEqual(here.rows.map((r) => [r.state, r.fresh]), [['running', true]], JSON.stringify(here.unverified));
  assert.equal(here.status, 'ok');
  assert.deepEqual([...reading.atWork(here)], ['app:RD-1']);
  for (const programs of [null, [], [{ pid: 4242, group: 4242, started: began / 1000 + 900, command: 'editor' }]]) {
    const gone = read(programs);
    assert.deepEqual(gone.rows.map((r) => [r.state, r.fresh]), [['requested', false]]);
    assert.equal(reading.atWork(gone).size, 0);
  }
});
