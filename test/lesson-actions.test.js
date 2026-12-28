// COMP-ROOM-LEARNING, rows B-LD, B-LE, B-LO, B-LG, 066: a person's proposal, decision, review and withdrawal through Compose.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { projectLessonEvidence } from '../lib/lesson-evidence.js';
import { attachLessonEvidence } from '../server/lesson-evidence.js';
import { reviewStore, tooOld } from './helpers/lesson-review.js';

const day = (offset) => { const d = new Date(Date.now() + offset * 86_400_000); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

/** The real route over `root`, as the desktop's token calls it. */
async function serve(t, root, env = {}) {
  const before = { ...process.env };
  Object.assign(process.env, { COMPOSE_API_TOKEN: 'test-token', ...env });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workspace = { id: 'test-history', root }; next(); });
  attachLessonEvidence(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections(); server.close();
    for (const key of ['COMPOSE_API_TOKEN', ...Object.keys(env)]) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  });
  const url = `http://127.0.0.1:${server.address().port}/api/process/lessons`;
  const post = async (body, headers = {}) => {
    const response = await fetch(url, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': 'test-history', 'x-compose-token': 'test-token', ...headers } });
    return { status: response.status, body: await response.json() };
  };
  const read = async () => (await fetch(url, { headers: { 'X-Compose-Workspace-Id': 'test-history' } })).json();
  return { post, read };
}

test('proposal, decision, review and withdrawal are separate records a person makes in order', { timeout: 60000, skip: tooOld }, async (t) => {
  const s = reviewStore();
  t.after(s.remove);
  const { post, read } = await serve(t, s.root, s.env);
  const { clusterId, second } = s.ids;
  const seen = async () => (await read()).lessons.find((l) => l.clusterId === clusterId).version;
  const first = (await read()).proposals[0];
  assert.equal(first.review.state, 'overdue');

  const log = join(s.root, '.stratum/learn/lifecycle.jsonl');
  const stored = readFileSync(log, 'utf8');
  const wanted = { action: 'propose', seen: await seen(), revisionId: second, reason: 'It came back.', measure: 'Passes first time.', reviewOn: day(7), lane: 'main' };
  // Nothing of this may leave a row.
  assert.equal((await post(wanted, { 'x-compose-token': 'wrong' })).status, 401);
  assert.equal((await post(wanted, { 'x-compose-token': '', Authorization: 'Bearer phone' })).status, 401);
  assert.equal((await post(wanted, { 'X-Compose-Workspace-Id': 'other' })).status, 409);
  assert.deepEqual(await post({ ...wanted, reason: ' ' }), { status: 400, body: { error: 'Fill in the reason.' } });
  assert.deepEqual(await post({ ...wanted, reviewOn: '' }), { status: 400, body: { error: 'Fill in the review date.' } });
  assert.equal((await post({ ...wanted, reviewOn: day(-1) })).status, 400);
  assert.equal((await post({ ...wanted, by: 'somebody' })).status, 400);
  assert.equal((await post({ ...wanted, seen: wanted.seen + 1 })).status, 409);
  assert.equal(readFileSync(log, 'utf8'), stored);

  assert.deepEqual(await post(wanted), { status: 200, body: { saved: true } });
  const stale = await post(wanted);
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /changed since you opened it/);
  let now = await read();
  const proposal = now.proposals.at(-1);
  assert.deepEqual([proposal.reason, proposal.measure, proposal.reviewOn, proposal.lane, proposal.by, proposal.decision, proposal.review.state],
    ['It came back.', 'Passes first time.', day(7), 'main', 'human', null, 'undecided']);
  assert.equal(now.offers.length, 4, 'a proposal offers nothing');

  assert.equal((await post({ action: 'decide', seen: await seen(), proposalId: proposal.proposalId, decision: 'approved', reason: 'Fine.' })).status, 200);
  assert.equal((await read()).proposals.at(-1).review.state, 'planned');
  assert.equal((await post({ action: 'keep', seen: await seen(), clusterId, proposalId: proposal.proposalId, reason: 'Still right.' })).status, 200);
  assert.deepEqual((({ state, result, reason, by }) => ({ state, result, reason, by }))((await read()).proposals.at(-1).review),
    { state: 'done', result: 'kept', reason: 'Still right.', by: 'human' });
  assert.equal((await post({ action: 'withdraw', seen: await seen(), clusterId, reason: 'Too vague.' })).status, 200);

  now = await read();
  assert.deepEqual(now.decisions.map((d) => [d.kind, d.withdrawn ?? false, d.reason]), [['ack', false, 'Still right.'], ['retire', true, 'Too vague.']]);
  assert.equal(now.proposals.length, 2);
  assert.equal(now.offers.length, 4, 'the history stays');
  assert.equal((await post({ ...wanted, seen: await seen() })).status, 400, 'a withdrawn lesson takes no proposal');
  assert.equal((await post({ action: 'resume', seen: await seen(), clusterId, reason: 'Needed again.' })).status, 200);

  // The command line reads the same record the screen does.
  const cli = JSON.parse(execFileSync(process.execPath, [resolve('bin/compose.js'), 'lesson-history'], { cwd: s.root,
    env: { ...process.env, HOME: s.parent, COMPOSE_TARGET: s.root }, stdio: ['ignore', 'pipe', 'ignore'] }));
  const { workspaceId, observedAt, ...screen } = await read();
  assert.deepEqual(cli, screen);
});

test('ties runs to the text they were offered, reads use only where it was reported, and counts the runs without it', { timeout: 60000, skip: tooOld }, async (t) => {
  const s = reviewStore();
  t.after(s.remove);
  const { read } = await serve(t, s.root, s.env);
  const reading = await read();
  const offers = new Map(reading.offers.map((o) => [o.runId, o]));
  assert.deepEqual([s.ids.used, s.ids.silent, s.ids.failed, s.ids.late].map((id) => offers.get(id).revisionId),
    [s.ids.first, s.ids.first, s.ids.first, s.ids.second]);
  assert.ok(offers.get(s.ids.used).reportedUse.at);
  for (const id of [s.ids.silent, s.ids.failed, s.ids.late]) assert.equal(offers.get(id).reportedUse, null);
  const group = reading.groups.find((g) => g.revisionId === s.ids.first);
  assert.deepEqual([group.offered.runs, group.without.runs, group.tooFew], [3, 2, true]);
  assert.deepEqual(new Set(group.others.map((o) => o.runId)), new Set(s.ids.without));
});

test('writes nothing for a folder whose record belongs to another project', { timeout: 60000, skip: tooOld }, async (t) => {
  const s = reviewStore();
  t.after(s.remove);
  execFileSync('git', ['init', '-q', s.root]);
  const child = join(s.root, 'part');
  mkdirSync(child);
  const { post } = await serve(t, child, s.env);
  const log = join(s.root, '.stratum/learn/lifecycle.jsonl');
  const stored = readFileSync(log, 'utf8');
  const got = await post({ action: 'withdraw', seen: 2, clusterId: s.ids.clusterId, reason: 'x' });
  assert.equal(got.status, 503);
  assert.match(got.body.error, /^Nothing was saved\./);
  assert.equal(readFileSync(log, 'utf8'), stored);
});

test('an older Stratum stays readable, and a change says that it cannot be recorded', async (t) => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_lesson_old_')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const old = { schema: 'stratum.lesson-evidence.v1', root: parent, inline: false, deliver: true, revisions: [], decisions: [], offers: [], issues: [] };
  const bin = join(parent, 'stratum.js');
  writeFileSync(bin, `if (process.argv[3] !== 'evidence') { console.error('Usage: stratum learn <harvest|list>'); process.exit(2); }\nconsole.log(${JSON.stringify(JSON.stringify(old))});\n`);
  chmodSync(bin, 0o755);
  const { post, read } = await serve(t, parent, { COMPOSE_STRATUM_TS_CLI_BIN: bin });
  assert.equal('proposals' in await read(), false, 'absent, not an empty list');
  const got = await post({ action: 'withdraw', seen: 0, clusterId: 'a'.repeat(64), reason: 'x' });
  assert.equal(got.status, 501);
  assert.match(got.body.error, /too old to record this/);
});

test('refuses a comparison group of a text the reading does not have', () => {
  const none = { runs: 0, held: 0, cameBack: 0, unknown: 0 };
  assert.throws(() => projectLessonEvidence({ schema: 'stratum.lesson-evidence.v1', root: '/a', deliver: false, inline: false, decisions: [], issues: [],
    offers: [], revisions: [], groups: [{ revisionId: 'a'.repeat(64), clusterId: 'c'.repeat(64), flow: 'plan', steps: ['plan'], from: '2026-12-01T00:00:00Z',
      to: null, offered: none, without: none, others: [], minKnown: 5, tooFew: true }] }, '/a'), /Unverifiable/);
});
