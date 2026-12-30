// The unit route must resolve against its own project and cut. Only a verified
// job can contribute the dated worktree records for that exact start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import express from 'express';
import { attachReader } from '../server/roadmap-reader.js';
import { attemptFiles } from './helpers/task-execution.js';

test('execution labels distinguish a live check, a recent observation and an older record', async () => {
  const { attemptState } = await import('../src/overview/taskExecution.js');
  const running = { state: 'running', fresh: true };
  assert.equal(attemptState({ ...running, alive: true }), 'Running at check');
  assert.equal(attemptState(running), 'Observed running');
  assert.equal(attemptState({ ...running, alive: false }), 'Observed running');
  assert.equal(attemptState({ ...running, fresh: false }), 'Last known · Running');
  assert.equal(attemptState({ ...running, fresh: false, alive: true }), 'Last known · Running');
  assert.equal(attemptState({ state: 'requested', fresh: false }), 'Last known · Requested');
  assert.equal(attemptState({ state: 'requested', fresh: true }), 'Requested');
  assert.equal(attemptState({ state: 'failed', fresh: false }), 'Failed');
});

const check = addFormats(new Ajv()).compile(JSON.parse(
  readFileSync(new URL('../docs/features/COMP-ROOM-ACCEPTANCE/observation-contract.json', import.meta.url)),
));

async function project(t) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_execution_')));
  const prior = process.env.COMPOSE_FLEET_WORKTREES_DIR;
  const trees = join(tmp, 'trees'), root = join(tmp, 'ws');
  t.after(() => {
    if (prior == null) delete process.env.COMPOSE_FLEET_WORKTREES_DIR;
    else process.env.COMPOSE_FLEET_WORKTREES_DIR = prior;
    rmSync(tmp, { recursive: true, force: true });
  });
  const files = attemptFiles(root, trees);
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: 'ws', paths: { roadmap: 'docs/ROADMAP.md' } }));
  process.env.COMPOSE_FLEET_WORKTREES_DIR = trees;
  const app = express();
  app.use((req, res, next) => { req.workspace = { id: 'ws', root }; next(); });
  attachReader(app);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const get = (path, id = 'ws') => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path,
    { headers: { 'X-Compose-Workspace-Id': id } });
  const response = await get('roadmap/reader');
  assert.equal(response.status, 200);
  return { ...files, trees, root, get, source: await response.json() };
}

test('the task inspector receives only the checkouts of an exact verified job, even after a folder is removed', async t => {
  const { unit, get, jobs, source, trees } = await project(t);
  const path = 'units/' + unit + '/activity?cut=' + source.cut;
  assert.equal((await get(path, 'other')).status, 409);
  assert.equal((await get(path + 'expired')).status, 409);
  const report = await (await get(path)).json();
  assert.ok(check(report), JSON.stringify(check.errors));
  assert.equal(report.filtered, true);
  assert.deepEqual(report.rows.map(r => [r.job, r.placement.engine, r.placement.lane]),
    [['start-2', 'codex', 'shipping'], ['start-1', 'claude', 'shipping']]);
  assert.deepEqual(report.rows.map(r => r.checkouts.places.map(p => [p.folder, p.branch, p.last, p.head])),
    [2, 1].map(n => [['checkout-' + n + '/reports', 'feature/reports-' + n, 'removed', String(n).repeat(40)]]));
  assert.doesNotMatch(JSON.stringify(report), /wrong-mark|wrong-label|future|private|hidden-/);
  assert.equal(report.rows[1].placement.host, undefined);
  const all = await (await get('builds/activity?cut=' + source.cut)).json();
  assert.ok(all.rows.every(r => !r.checkouts), 'broad reads do not open the worktree records');
  const earlier = await (await get(path + '&job=start-1')).json();
  assert.deepEqual(earlier.rows, [report.rows[1]]);
  rmSync(join(trees, 'job-1.jsonl'));
  const partial = await (await get(path + '&job=start-1')).json();
  assert.deepEqual(partial.rows[0].checkouts.places, []);
  rmSync(jobs[1]);
  const missing = await (await get(path + '&job=start-2')).json();
  assert.deepEqual(missing.rows, []);
  assert.doesNotMatch(JSON.stringify(missing), /checkout-2|feature\/reports-2/);
});

test('a recorded result pins its own timestamp, never another workspace, run, wave, feature or attempt', async t => {
  const { selectedWorkflow, executionFor, jobKey, durationOf, durationText } = await import('../src/overview/taskExecution.js');
  const { get, unit, source } = await project(t);
  const report = await (await get('units/' + unit + '/activity?cut=' + source.cut)).json();
  const [latest, earlier] = report.rows;
  const workflow = { run: latest.run, wave: latest.wave, step: latest.step };
  const effort = { kind: 'wave', id: workflow.wave };
  const task = { id: workflow.wave + '#' + workflow.step, unit, workflow, recorded: {
    run: earlier.run, step: earlier.step, number: earlier.attempt, at: earlier.placement.finishedAt,
  } };
  const binding = selectedWorkflow(task, effort);
  const read = (patch, scope = binding) => executionFor('ws', scope, source, { ...report, ...patch });
  assert.equal(read().chosen, jobKey(earlier));
  assert.equal(durationText(durationOf(earlier)), '1m 00s');
  assert.equal(selectedWorkflow({ ...task, gone: true }, effort), null);
  assert.equal(selectedWorkflow({ ...task, unit: null }, effort), null);
  assert.equal(selectedWorkflow(task, { ...effort, id: 'elsewhere' }), null);
  assert.equal(selectedWorkflow({ ...task, workflow: { ...workflow, run: 'another' } }, effort), null);
  for (const key of ['run', 'wave', 'step']) assert.deepEqual(read({}, { ...binding, [key]: 'another' }).rows, []);
  for (const key of ['workspace', 'cut', 'revision']) assert.ok(read({ [key]: 'changed' }).error);
  for (const key of ['unit', 'project', 'feature']) assert.ok(read({ rows: [earlier, { ...latest, [key]: 'changed' }] }).error);
  assert.ok(read({ rows: [latest, latest] }).error);
  assert.equal(selectedWorkflow({ ...task, workflow: { ...workflow, wave: '' } }, { ...effort, id: '' }), null);
  assert.deepEqual(read({ rows: [{ ...latest, wave: null }] }).rows, []);
  for (const patch of [
    { checkouts: { places: 'lost', more: 0 } }, { checkouts: { places: [null], more: 0 } },
    { placement: { host: { label: 'bad' } } }, { placement: { finishedAt: 'tomorrow' } },
    { placement: { startedAt: new Date(Date.parse(report.readAt) + 5000).toISOString() } },
    { evidence: {} }, { state: 'unknown' },
  ]) assert.ok(read({ rows: [{ ...latest, ...patch }] }).error, JSON.stringify(patch));
  assert.equal(read({}, { ...binding, recorded: null }).chosen, null);
  assert.equal(read({}, { ...binding, recorded: { ...task.recorded, at: latest.placement.finishedAt } }).chosen, null);
  assert.equal(read({ rows: [earlier, { ...earlier, retry: 1, job: 'another' }] }).chosen, null);
  assert.equal(read({ rows: [latest] }).chosen, null);
  assert.equal(read({ coverage: 'partial' }).partial, true);
  assert.equal(read({ status: 'stale' }).stale, true);
  assert.ok(read({ status: 'denied' }).error);
  assert.equal(durationOf({ placement: { startedAt: latest.at, finishedAt: earlier.at } }), null);
});
