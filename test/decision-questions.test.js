import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import express from 'express';
import { verifyDecisionTask } from '../server/efforts-routes.js';
import { taskDecision } from '../lib/decision-place.js';
import { attachDecisionsRoutes } from '../server/decisions-routes.js';
import { readEffortsSources, resolveCite } from '../lib/efforts-sources.js';
import { buildEfforts, attachAsks } from '../lib/efforts.js';
import { readOwnerGates } from '../lib/owner-gates.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const question = {
  id: 'test_decide_format', status: 'open', ts: now / 1000, unit: 'EXPORT-1',
  text: 'QUESTION: What format?\nInclude a heading for each account.', by: 'test_writer',
};
const choice = { ...question, options: ['CSV', 'PDF'], default: 'CSV' };
const line = row => JSON.stringify(row) + '\n';
function project(t, rows = [choice], records = []) {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_questions_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = join(root, '.compose', 'data');
  mkdirSync(data, { recursive: true });
  const queue = join(root, 'queue.jsonl');
  writeFileSync(queue, rows.map(line).join(''));
  writeFileSync(join(data, 'records.json'), JSON.stringify({ records }));
  const paths = { targetRoot: root, opsRoot: root, stratumRoot: join(root, 'flows'),
    claimsDir: join(root, 'claims'), ownerQueueFile: queue, now, warn: () => {} };
  return { queue, paths };
}
async function read(paths) {
  const src = await readEffortsSources(paths);
  return buildEfforts({ ...src, waves: [{ id: 'SHEET', steps: [{ id: 'export', unit: 'EXPORT-1' }] }] });
}
test('pending requests keep full evidence and allowed actions, excluding notices and promises', async t => {
  const { paths, queue } = project(t, [choice, ...['FYI: export', 'UPDATED: format', 'APPLIED: title', 'QUESTION: Which date?', 'SECURITY: confirm review'].map((text, i) =>
    ({ ...question, text, id: 'notice-' + i })), { ...question, id: 'promise', kind: 'promise' },
    { ...question, id: 'bad', ts: null }]);
  const { waiting } = await read(paths);
  assert.deepEqual(waiting.map(r => r.id).sort(), ['bad', 'notice-3', 'notice-4', question.id]);
  const selected = waiting.find(r => r.id === question.id);
  assert.equal(selected.step, 'SHEET#export');
  assert.equal(selected.text, question.text);
  assert.equal(selected.recommended, 'CSV');
  assert.deepEqual(selected.action, { kind: 'choose', confirm: true });
  assert.deepEqual(waiting.find(r => r.id === 'notice-3').action, { kind: 'reply', confirm: false });
  assert.deepEqual(waiting.find(r => r.id === 'notice-4').action, { kind: 'resolve', confirm: true });
  assert.equal(waiting.find(r => r.id === 'bad').action.kind, 'inspect');
  assert.ok(!readOwnerGates({ file: queue, now, warn: () => {} }).gates.some(r => r.qid === 'promise'));
});
test('a matching project ID alone does not merge a different question or authorize a reply', async t => {
  const record = { kind: 'ask', state: 'open', id: question.id, title: 'Set the release date', text: 'Another question' };
  const { paths } = project(t, [choice], [record]);
  const { waiting } = await read(paths);
  assert.equal(waiting.length, 2);
  const own = waiting.find(r => r.src === 'records');
  assert.equal(own.action.kind, 'inspect');
  assert.equal(resolveCite(own.line.cites[0], paths).text, record.title);
  assert.equal(waiting.find(r => r.src === 'owner-queue').action.kind, 'inspect');
});
test('confirmed queue mirrors are counted once and notices remain out of the list', async t => {
  const records = [choice, { ...question, id: 'info', text: 'FYI: noted' }].map(({ id, text }) =>
    ({ id, kind: 'ask', title: text, text, state: 'open', keys: { queue_kind: 'ask', unit: 'EXPORT-1' } }));
  const { paths } = project(t, [choice, { ...question, id: 'info', text: 'FYI: noted' }], records);
  assert.deepEqual((await read(paths)).waiting.map(r => r.src), ['owner-queue']);
});
test('only a unique recorded unit identifies a task, regardless of misleading text', () => {
  const effort = (id, unit) => ({ id, pieces: [{ id: id + '#render', today: { unit } }] });
  const row = { ...question, text: 'OTHER-1 is an example', src: 'owner-queue' };
  const first = effort('ONE', 'OTHER-1'), second = effort('TWO', 'EXPORT-1');
  assert.equal(attachAsks([row], [first, second]).waiting[0].step, 'TWO#render');
  const both = attachAsks([row], [second, effort('THREE', 'EXPORT-1')]);
  assert.equal(both.waiting[0].step, undefined);
  assert.equal(both.edges.length, 0);
  assert.equal(both.waiting[0].matchCount, 2);
  assert.equal(both.waiting.length, 1);
  assert.equal(both.waiting[0].holds, undefined);
  assert.equal(attachAsks([{ ...row, unit: null }], [first]).waiting[0].step, undefined);
});
test('receipt reads use the configured queue, exact version and unit against a warmed History cache', async t => {
  const { paths, queue } = project(t);
  const app = express();
  attachDecisionsRoutes(app, { env: { COMPOSE_OWNER_QUEUE_FILE: queue }, deps: { opsRoot: paths.opsRoot } });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port + '/api/decisions/queue-entry?id=' + question.id;
  const url = base + '&version=' + question.ts + '&unit=EXPORT-1';
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await (await fetch(url)).json()).status, 'open');
  const answer = 'OWNER (via cockpit): CSV';
  appendFileSync(queue, line({ ...choice, status: 'closed', answer, closed_ts: question.ts + 1 }));
  const receipt = await (await fetch(url)).json();
  assert.equal(receipt.status, 'closed');
  assert.equal(receipt.answered, answer);
  assert.equal(receipt.version, String(question.ts));
  assert.equal((await fetch(url.replace('EXPORT-1', 'EXPORT-2'))).status, 409);
  appendFileSync(queue, line({ ...choice, ts: question.ts + 2 }));
  assert.equal((await fetch(url)).status, 409);
  writeFileSync(queue, '{');
  assert.equal((await fetch(url)).status, 503);
});
test('an explicit queue mirror keeps its original wording, only the current posting supplies actions and a task', async t => {
  const text = 'QUESTION: ' + '📈'.repeat(4200) + ' Which period?';
  const rows = [choice, { ...choice, id: 'new-name', text }, { ...choice, id: 'notice', text: 'FYI: collected' }];
  const records = rows.map(({ id }) => ({ id, kind: 'ask', state: 'open', text: 'Old words ',
    keys: { queue_kind: 'ask', unit: 'OTHER-1' } }));
  const { paths } = project(t, rows, records);
  const { waiting } = await read(paths);
  assert.deepEqual(waiting.map(row => [row.id, row.src, row.action.kind, row.step]).sort(),
    ['new-name', choice.id].map(id => [id, 'owner-queue', 'choose', 'SHEET#export']));
  assert.equal(waiting.find(row => row.id === 'new-name').text, text);
});

test('a task with two open questions verifies each full request against the current project', async t => {
  const later = { ...question, id: 'test_date', text: 'Which date?', ts: question.ts + 1 };
  const { paths, queue } = project(t, [choice, later]);
  const root = paths.targetRoot;
  const wave = join(root, 'units', 'SHEET');
  mkdirSync(wave, { recursive: true });
  mkdirSync(paths.claimsDir);
  mkdirSync(paths.stratumRoot);
  writeFileSync(join(paths.claimsDir, 'SHEET.json'), JSON.stringify({ wave: 'SHEET', run_id: 'test-sheet', claims: {} }));
  writeFileSync(join(paths.stratumRoot, 'test-sheet.json'), JSON.stringify({
    id: 'test-sheet', steps: { export: { status: 'ready', attempts: [] } },
  }));
  mkdirSync(join(root, 'units', 'EXPORT-1'));
  writeFileSync(join(wave, 'wave.stratum.yaml'), JSON.stringify({
    flows: { wave: { steps: [{ id: 'export', do: 'BUILD unit=EXPORT-1' }] } },
  }));
  const env = { HOME: root, COMPOSE_EFFORTS_OPS_ROOT: root, COMPOSE_OWNER_QUEUE_FILE: queue,
    STRATUM_STATE_ROOT: paths.stratumRoot, WAVE_CLAIMS_DIR: paths.claimsDir };
  const workspace = { id: 'test', root };
  const { waiting } = buildEfforts(await readEffortsSources(paths));
  assert.equal(waiting.length, 2);
  const check = row => verifyDecisionTask({ id: row.id, version: row.version, unit: row.unit,
    task: taskDecision(workspace.id, row) }, workspace, env, () => {});
  for (const row of waiting) {
    assert.equal(row.step, 'SHEET#export');
    assert.equal(await check(row), true);
    assert.equal(await check({ ...row, id: 'test_missing' }), false);
    assert.equal(await check({ ...row, version: '0' }), false);
  }
  appendFileSync(queue, line({ ...later, status: 'closed', answer: 'Tuesday', closed_ts: later.ts + 1 }));
  for (const row of waiting) assert.equal(await check(row), row.id === choice.id);
});

test('a queue mark cannot hide a project question when both author and body disagree', async t => {
  const other = {
    kind: 'ask', state: 'open', id: choice.id, title: 'Which invoice?', text: 'Which invoice?',
    created_by: 'another_writer', keys: { queue_kind: 'ask', unit: 'INVOICE-2' },
  };
  const { paths } = project(t, [choice], [other]);
  const { waiting } = await read(paths);
  assert.deepEqual(waiting.map(r => [r.src, r.unit, r.action.kind]), [
    ['owner-queue', choice.unit, 'inspect'], ['records', 'INVOICE-2', 'inspect'],
  ]);
  for (const row of waiting) assert.match(row.action.reason, /both sources/);
  assert.equal(resolveCite(waiting[1].line.cites[0], paths).text, other.title);
});

test('a marked repost from the same author survives changed wording and unit; matching original text tolerates a handoff', async t => {
  const mirror = { id: choice.id, kind: 'ask', state: 'open', keys: { queue_kind: 'ask', unit: 'OLD-1' },
    transitions: [{ by: choice.by }], text: 'Prior draft' };
  const other = { ...choice, id: 'reassigned', by: 'another_writer' };
  const { paths } = project(t, [choice, other], [mirror, { ...mirror, id: other.id, text: choice.text }]);
  const { waiting } = await read(paths);
  assert.deepEqual(waiting.map(r => [r.src, r.action.kind, r.step]), [
    ['owner-queue', 'choose', 'SHEET#export'], ['owner-queue', 'choose', 'SHEET#export'],
  ]);
});

test('finished or retired occurrences do not compete with live tasks, become holds or create a false match', () => {
  const wave = (id, state, gone) => ({ id, state, pieces: [{ id: id + '#a', state, today: { unit: choice.unit, gone } }] });
  const old = wave('OLD', 'done'), gone = wave('REMOVED', 'next', true), current = wave('ACTIVE', 'next');
  const row = { ...choice, src: 'owner-queue' };
  const { waiting, edges } = attachAsks([row], [old, gone, current]);
  assert.equal(waiting[0].step, 'ACTIVE#a');
  assert.equal(waiting[0].matchCount, undefined);
  assert.deepEqual(edges.map(edge => edge.to), ['ACTIVE']);
  const onlyDone = attachAsks([row], [old, gone, wave(choice.unit, 'done')]);
  assert.equal(onlyDone.waiting[0].step, undefined);
  assert.equal(onlyDone.edges.length, 0);
  assert.equal(onlyDone.askEfforts.length, 1);
  assert.equal(old.state, 'done');
  const several = attachAsks([row], [old, gone, current, wave('ALSO', 'moving')]);
  assert.equal(several.waiting[0].matchCount, 2);
  assert.equal(several.edges.length, 0);
});

test('a project whose only decisions are answered approvals is not said to have none recorded', async t => {
  const { paths } = project(t, []);
  const data = join(paths.targetRoot, '.compose', 'data');
  rmSync(join(data, 'records.json'));
  const asks = async (...statuses) => {
    writeFileSync(join(data, 'vision-state.json'), JSON.stringify({ items: [], connections: [], gates: statuses.map((status, i) => ({ id: 'g' + i, status })) }));
    return (await readEffortsSources(paths)).sources.asks;
  };
  assert.deepEqual(await asks('pending'), { ok: true, absent: true }, 'an approval still waiting is no history');
  assert.deepEqual(await asks('resolved', 'pending'), { ok: true });
});

test('unreadable approval history never reports an empty decision history', async t => {
  const { paths } = project(t, []);
  const data = join(paths.targetRoot, '.compose', 'data');
  rmSync(join(data, 'records.json'));
  const file = join(data,'vision-state.json');
  for (const bytes of ['{', '{"gates":{}}']) {
    writeFileSync(file,bytes);
    const status = (await readEffortsSources(paths)).sources.asks;
    assert.equal(status.ok,false);
    assert.match(status.why,/approval history unreadable/);
    assert.equal(status.absent,undefined);
  }
});
