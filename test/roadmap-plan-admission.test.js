// Exercise the HTTP reader and approval boundary on disk. Each request is held
// before dispatch. No test needs an agent, provider, or running queue.
import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchWorld } from './helpers/launch-world.js';
import { composedRoadmaps } from '../lib/roadmap-reader/composition.js';
import { declaredPlan } from '../lib/roadmap-reader/plan-projection.js';
import { claimStart, finishStart, launchReceipts } from '../lib/roadmap-launch-receipts.js';

const service = '/api/roadmap/execution';
const unit = 'RD1-A';
const feature = 'app:RD-1';
const requirement = { stage: 'test', kind: 'package', product: 'app', name: 'api', constraint: '>=2' };
const review = {
  links: [{ kind: 'depends_on', to_code: 'RD-2' }],
  planningFactors: { version: 1, files: ['src/report.js'], people: ['Lee'] },
  build_requirements: [requirement],
};

async function desk(t) {
  const w = await launchWorld(t);
  w.write('.compose/data/feature-events.jsonl', '');
  w.feature('RD-1', review);
  w.feature('RD-2', { status: 'COMPLETE' });
  w.unit(unit, 'RD-1', { depends_on: ['BASE-A'] });
  w.queue('BASE-A', { state: 'landed', title: 'Worker step' });
  w.answer = () => assert.fail('No work may be dispatched');
  t.after(() => assert.equal(w.calls.length, 0));
  return w;
}

async function preview(w) {
  const family = composedRoadmaps([{ id: 'desk', root: w.root }]);
  const graph = declaredPlan(family);
  const body = { workspace: 'desk', revision: family.workspaces[0].revision, feature, unit };
  const reply = await w.post(service + '/preview', body);
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  const { summary, words } = reply.body;
  const { request, digest, expires } = summary;
  const start = changes => w.post(service + '/start', { ...body, request, digest, expires, ...changes });
  const status = () => w.get(service + '/status?request=' + request);
  return { graph, summary, words, start, status };
}

test('a durable claim retains the same reviewed graph source, unit requirements and files as its preview', async t => {
  const w = await desk(t);
  const { graph, summary, words, start, status } = await preview(w);
  assert.deepEqual(launchReceipts(w.root), []);
  assert.deepEqual(words.review.prerequisites, [
    { id: 'app:RD-2', status: 'COMPLETE' }, { id: 'BASE-A', status: 'finished' },
  ]);
  assert.deepEqual(summary.review, words.review);
  const record = graph.records.find(item => item.id.work === 'RD-1');
  assert.deepEqual(words.review.subject, record.id);
  assert.equal(words.review.sourceRevision, record.sourceRevision);
  assert.deepEqual(words.review.requirements, [requirement]);
  assert.doesNotMatch(JSON.stringify(summary), /test_launch_world_/);
  // Save the real ledger claim without a launcher. A lost reply must return the same evidence.
  claimStart(w.root, summary);
  assert.equal((await start()).body.state, 'pending');
  assert.deepEqual((await status()).body.receipt.review, words.review);
  finishStart(w.root, summary.request, { state: 'refused', reason: 'Held in rehearsal' });
  assert.equal((await start()).body.state, 'refused');
  assert.deepEqual((await status()).body.receipt.review, words.review);
  assert.equal(launchReceipts(w.root).length, 1);
});

test('a request already on the ledger cannot describe a different roadmap revision', async t => {
  const w = await desk(t);
  const { summary, start } = await preview(w);
  claimStart(w.root, summary);
  const reply = await start({ revision: 'different' });
  assert.equal(reply.status, 409);
  assert.match(reply.body.error, /request changed/i);
  assert.equal(launchReceipts(w.root)[0].revision, summary.revision);
});

test('an approved wave rechecks Cadence and a newly occupied wave cap independently of fleet slots', async t => {
  const w = await desk(t);
  const wave = w.wave(unit, 'RD-1');
  w.write('scripts/cadence_list.json', { wave_concurrency: 1 });
  const approved = await wave.preview();
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  w.authorCheck = { decision: 'hold', line: 'Cadence hold' };
  const refused = await wave.launch(approved);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Cadence hold/);
  w.authorCheck = { decision: 'pass' };
  const again = await wave.preview();
  assert.equal(again.status, 200);
  w.write('claims/W-2.json', { wave: 'W-2', run_id: 'test-run-2', claims: { build: { token: 'busy' } } });
  w.write('flows/test-run-2.json', { status: 'running', steps: { build: { status: 'running', dispatchToken: 'busy' } } });
  const list = await w.get(service);
  assert.equal(list.body.waveLimit.running, 1);
  assert.match(list.body.entries.find(row => row.id === unit).why, /wave.*(limit|place)/i);
  const full = await wave.launch(again);
  assert.equal(full.status, 409);
  assert.equal(full.body.notSubmitted, true);
  assert.match(full.body.error, /wave.*(limit|place)/i);
  assert.deepEqual(launchReceipts(w.root).map(r => r.state), ['refused', 'refused']);
});

test('a graph or simulation cannot stand in for active commitment or separate start permission', async t => {
  const w = await desk(t);
  const { graph, start, status } = await preview(w);
  const invalid = await start({ graph });
  assert.equal(invalid.status, 409);
  assert.equal((await status()).body.state, 'unknown');
  w.feature('RD-1', { ...review, commitment: 'backlog' });
  const held = await start();
  assert.equal(held.status, 409);
  assert.equal(held.body.notSubmitted, true);
  assert.equal((await status()).body.state, 'refused');
  assert.match((await w.preview()).body.error, /active plan approval/);
});

test('unreadable claims hold only wave steps and recover on a fresh preview', async t => {
  const w = await desk(t);
  w.feature('RD-3');
  w.unit('RD3-A', 'RD-3');
  const wave = w.wave(unit, 'RD-1');
  const approved = await wave.preview();
  assert.equal(approved.status, 200);
  for (const claims of [[], { other: {} }, '{']) {
    w.write('claims/W-2.json', claims === '{' ? claims : { wave: 'W-2', run_id: 'test-run-2', claims });
    const plan = await wave.preview();
    assert.equal(plan.status, 409);
    assert.match(plan.body.error, /Wave claim count unavailable/);
    assert.equal((await w.preview('RD3-A')).status, 200);
  }
  w.write('claims/W-2.json', { wave: 'W-2', run_id: 'test-run-2', claims: {} });
  assert.equal((await wave.preview()).status, 200);
  assert.deepEqual(launchReceipts(w.root), []);
  w.write('claims/W-2.json', '{');
  const held = await wave.launch(approved);
  assert.equal(held.status, 409);
  assert.equal(held.body.notSubmitted, true);
  assert.match(held.body.error, /Wave claim count unavailable/);
  assert.deepEqual(launchReceipts(w.root).map(row => row.state), ['refused']);
});
