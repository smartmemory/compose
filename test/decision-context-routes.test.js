// End to end through the local approvals, decision record and context readers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { openRecord, transitionRecord } from '../lib/records.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { attachDecisionContext } from '../server/decision-context.js';
import { createAuthGate } from '../server/auth-middleware.js';
import { createAuthStore } from '../server/auth-store.js';
import { attachVisionRoutes } from '../server/vision-routes.js';
import { VisionStore } from '../server/vision-store.js';
import { approvalResult, gateReadback } from '../src/lib/gateReceipt.js';

async function fixture(t, { fallback = false, paired = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-decision-history-')));
  const data = join(root, '.compose', 'data');
  mkdirSync(data, { recursive: true });
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, '.compose/compose.json'), '{}');
  const workspace = deriveId({ root }).id;
  const store = new VisionStore(data);
  const app = express();
  app.use(express.json());
  const access = paired ? addPhone(t, app, root) : {};
  app.use((req, res, next) => { req.workspace = { root, id: workspace };
    if (fallback) res.set('X-Compose-Workspace-Fallback', 'true');
    next(); });
  attachVisionRoutes(app, { store, scheduleBroadcast() {}, broadcastMessage() {}, projectRoot: root });
  const gateTime = Date.now() + 60_000;
  attachDecisionContext(app, { storeFor: dir => dir === root ? store : null, now: () => gateTime + 600_000 });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(async () => {
    await new Promise(done => server.close(done));
    rmSync(root, { recursive: true, force: true });
  });
  const http = async (path, body, expected = 200, headers) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(headers ?? access.desktop) }, body: body && JSON.stringify(body),
    });
    const result = await res.json();
    assert.equal(res.status, expected, JSON.stringify(result).slice(0, 250));
    return result;
  };
  async function file(id, title, details = {}, { approve = true, wrong = false, outcome = 'approve' } = {}) {
    const rule = { id, title, workspace, topic: 'report', project: 'books', repositories: ['app', 'site'],
      effective: new Date(gateTime).toISOString(), ...details };
    const artifact = 'docs/' + id + '.md';
    const text = '---\ncompose_decision: ' + JSON.stringify(rule) + '\n---\nReason for ' + title;
    writeFileSync(join(root, artifact), text);
    const gate = await http('vision/gates', { flowId: 'test-' + id, artifact, stepId: 'decision_scope', summary: title }, 201);
    if (approve) {
      const answer = await http('vision/gates/' + encodeURIComponent(gate.id) + '/resolve', {
        workspaceId: workspace, outcome, reviewVersion: gate.reviewVersion,
      });
      assert.equal(answer.reviewedVersion, gate.reviewVersion);
    }
    openRecord(data, { kind: 'decision', id, title, by: 'test_owner',
      keys: { review_gate: gate.id, review_version: wrong ? 'wrong' : gate.reviewVersion } });
    writeFileSync(join(root, artifact), 'An unapproved edit');
    return gate;
  }
  return { root, data, store, file, gateTime, http, workspace, phone: access.phone, read: (params = {}, expected, headers) =>
    http('decisions/context?' + new URLSearchParams(params), undefined, expected, headers) };
}

// Exercise both readers against the same approval with the real device middleware.
function addPhone(t, app, root) {
  const previous = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'test-decision-desktop';
  t.after(() => {
    if (previous === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = previous;
  });
  const dir = join(root, 'test-pairing');
  mkdirSync(dir);
  const store = createAuthStore(dir);
  const device = store.consumePairingCode(store.createPairingCode().code, { name: 'test-phone', user_agent: 'test' });
  app.use(createAuthGate({ store }));
  return { desktop: { 'x-compose-token': process.env.COMPOSE_API_TOKEN }, phone: { authorization: 'Bearer ' + device.access_token } };
}

test('desktop History opens only the saved report outside docs while the phone keeps its usual limits', async t => {
  const { root, http, workspace, read, phone } = await fixture(t, { paired: true });
  const artifact = 'test-report.md';
  const original = 'Reviewed in March';
  writeFileSync(join(root, artifact), original);
  const gate = await http('vision/gates', { flowId: 'test-report', artifact, stepId: 'report', summary: 'Monthly totals' }, 201);
  const path = 'vision/gates/' + encodeURIComponent(gate.id);
  await http(path + '/resolve', { workspaceId: workspace, outcome: 'approve', reviewVersion: gate.reviewVersion });
  writeFileSync(join(root, artifact), 'Unreviewed draft for April');
  const selected = { approval: gate.id, version: gate.reviewVersion };
  const [row] = (await read(selected)).rows;
  assert.equal(row.file, artifact);
  assert.equal(row.document, createHash('sha256').update(original).digest('hex'));
  const address = path + '/versions/' + row.document;
  assert.equal((await http(address)).text, original);
  const [limited] = (await read(selected, 200, phone)).rows;
  assert.equal(limited.id, gate.id);
  assert.equal(limited.document, undefined);
  assert.equal(limited.file, undefined);
  await http(address, undefined, 404, phone);
});

test('approved, dated scope uses the reviewed snapshot across two projects, even when the current file differs', async t => {
  const { file, read, gateTime, data } = await fixture(t);
  await file('test-first', 'Monthly reports');
  const gate = await file('test-second', 'Weekly reports', { except: ['site'], work: ['TEST-WORK-1'],
    replaces: 'test-first', effective: new Date(gateTime + 120_000).toISOString() });
  await file('test-unrelated', 'Annual reports', { project: 'pictures' });
  await file('test-draft', 'Unapproved plan', {}, { approve: false });
  openRecord(data, { kind: 'decision', id: 'test-open', title: 'Standing without scope', by: 'test_owner' });
  const snapshot = readFileSync(join(data, 'records.json'));
  const now = await read({ project: 'books', repo: 'app', q: 'TEST-WORK-1' });
  assert.deepEqual(now.sourceErrors, {});
  assert.equal(now.rows.length, 1);
  assert.equal(now.effective.length, 1);
  const winner = now.effective[0];
  assert.equal(winner.current.id, 'test-second');
  assert.equal(winner.current.version, gate.reviewVersion);
  assert.equal(winner.current.reason, 'Reason for Weekly reports');
  assert.equal(winner.previous[0].reason, 'Reason for Monthly reports');
  assert.equal((await read({ project: 'books', repo: 'site' })).effective[0].current.id, 'test-first');
  assert.equal((await read({ project: 'pictures', repo: 'app' })).effective[0].current.id, 'test-unrelated');
  const then = await read({ project: 'books', repo: 'app', at: new Date(gateTime + 1).toISOString() });
  assert.equal(then.effective[0].current.id, 'test-first');
  assert.equal((await read()).unverified, 2);
  assert.deepEqual(snapshot, readFileSync(join(data, 'records.json')));
  await read({ workspace: 'another' }, 409);
  await read({ at: 'bad' }, 400);
});

test('missing or changed approval evidence and unreadable records stay unknown, with history available', async t => {
  const { file, read, data } = await fixture(t);
  await file('test-start', 'Monthly reports');
  await file('test-changed', 'Weekly reports', { replaces: 'test-start' }, { wrong: true });
  const changed = await read();
  assert.ok(changed.sourceErrors.evidence);
  assert.deepEqual(changed.effective, []);
  assert.ok(changed.rows.some(r => r.problem?.match(/version/)));
  writeFileSync(join(data, 'records.json'), '{invalid');
  const broken = await read();
  assert.ok(broken.sourceErrors.records);
  assert.deepEqual(broken.effective, []);
  assert.equal(broken.rows.filter(r => r.kind === 'approval').length, 2);
});

test('a conflicting decision marks only its project and repo uncertain', async t => {
  const { file, read } = await fixture(t);
  await file('test-first', 'Monthly reports');
  await file('test-other', 'Daily reports', { repositories: ['app'] });
  const result = await read();
  assert.match(result.effective.find(r => r.repo === 'app').problem, /conflict/i);
  assert.equal(result.effective.find(r => r.repo === 'site').current.id, 'test-first');
});

test('history search, state and pagination never reinstate an earlier decision', async t => {
  const { file, data, read, gateTime } = await fixture(t);
  await file('test-jan', 'January totals');
  await file('test-feb', 'February totals', { replaces: 'test-jan', effective: new Date(gateTime + 5000).toISOString() });
  const context = await read({ record: 'test-jan' });
  assert.equal(context.rows.length, 1);
  assert.deepEqual(context.rows[0].replacedBy, [{ id: 'test-feb', title: 'February totals' }]);
  const earlier = await read({ q: 'January' });
  assert.equal(earlier.rows.length, 1);
  assert.deepEqual(earlier.effective.map(row => row.current.id), ['test-feb', 'test-feb']);
  for (let i = 0; i < 51; i++) {
    openRecord(data, { kind: 'decision', id: 'test-log-' + i, title: 'Test event ' + i, by: 'test_owner' });
  }
  const firstPage = await read({ state: 'open', q: 'Test event' });
  assert.equal(firstPage.total, 51);
  assert.equal(firstPage.rows.length, 50);
  const second = await read({ state: 'open', q: 'Test event', cursor: firstPage.nextCursor });
  assert.equal(second.rows.length, 1);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...firstPage.rows, ...second.rows].map(r => r.id)).size, 51);
  assert.deepEqual(firstPage.effective, second.effective);
  assert.equal((await read({ state: 'void' })).total, 0);
});

test('migrated records preserve actual decision time, distinguish text citations and link only known successors', async t => {
  const { data, read } = await fixture(t);
  const { addOrder, supersedeOrder } = await import('../lib/live-state.js');
  const { migrateLiveStateToRecords } = await import('../lib/state-migrations.js');
  const at = '2025-01-01T10:00:00Z';
  const first = addOrder(data, { text: 'Deliver monthly', at, source: 'ledger.md:5', by: 'test' }).order;
  const other = addOrder(data, { text: 'Deliver weekly', supersedes: [first.id], source: 'ledger.md:8' }).order;
  const loose = addOrder(data, { text: 'Ask for a review', source: 'ledger.md:9' }).order;
  supersedeOrder(data, { id: loose.id, superseded_by: 'ledger.md:21', reason: 'No longer needed' });
  migrateLiveStateToRecords(data);
  const snap = readFileSync(join(data, 'records.json'));
  const result = await read();
  assert.deepEqual(result.effective, []);
  assert.equal(result.unverified, 3);
  assert.equal(result.unscopedOpen, 1);
  const old = result.rows.find(r => r.id === first.id);
  assert.equal(Date.parse(old.at), Date.parse(at));
  assert.equal(old.source, 'ledger.md:5');
  assert.equal(old.successor, other.id);
  assert.deepEqual(result.rows.find(r => r.id === other.id).earlierIds, [first.id]);
  const closed = result.rows.find(r => r.id === loose.id);
  assert.equal(closed.successor, undefined);
  assert.equal(closed.reference, 'ledger.md:21');
  assert.equal(closed.change, 'No longer needed');
  assert.equal((await read({ q: 'ledger.md:21' })).total, 1);
  assert.deepEqual((await read({ scope: 'unverified', state: 'open' })).rows.map(r => r.id), [other.id]);
  assert.deepEqual(snap, readFileSync(join(data, 'records.json')));
});

test('a saved approval opens only its exact result, even after a decision links its evidence', async t => {
  const { file, read, http, workspace } = await fixture(t);
  const first = await file('test-first', 'Report');
  const second = await file('test-second', 'Report', { project: 'pictures' }, { outcome: 'revise' });
  const selected = { approval: second.id, version: second.reviewVersion };
  const answer = await read(selected);
  assert.deepEqual(answer.rows.map(r => [r.kind, r.id, r.state]), [['approval', second.id, 'revise']]);
  assert.equal(answer.rows[0].version, second.reviewVersion);
  const linked = await read({ approval: first.id, version: first.reviewVersion });
  assert.deepEqual(linked.rows.map(r => [r.kind, r.scope.gateId]), [['decision', first.id]]);
  assert.deepEqual(linked.effective, answer.effective);
  assert.equal((await read({ ...selected, version: 'other' })).total, 0);
  assert.equal((await read({ ...selected, approval: 'other' })).total, 0);
  await read({ approval: second.id }, 400);
  await read({ version: second.reviewVersion }, 400);
  await read({ ...selected, record: 'test-first' }, 400);
  await read({ ...selected, workspace: 'another' }, 409);

  const ref = { workspaceId: workspace, gateId: second.id };
  const gate = await http('vision/gates/' + encodeURIComponent(second.id));
  const checked = gateReadback(ref, gate, workspace, workspace);
  assert.equal(gateReadback(ref, gate, workspace, 'another'), null);
  assert.equal(gateReadback(ref, gate, 'another', workspace), null);
  const duplicate = await http('vision/gates/' + encodeURIComponent(second.id) + '/resolve', {
    workspaceId: workspace, outcome: 'approve', reviewVersion: second.reviewVersion,
  });
  assert.ok(duplicate.alreadyResolved);
  const reply = { ...duplicate, checkedGate: checked };
  const actual = approvalResult(reply, second.id, second.reviewVersion, 'approved');
  assert.equal(actual.label, 'Revision requested');
  assert.match(actual.note, /not applied/);
  assert.ok(approvalResult(reply, second.id, 'other', 'approved').uncertain);
  assert.ok(approvalResult(reply, first.id, first.reviewVersion, 'approved').uncertain);
  assert.ok(approvalResult({ error: 'Disconnected' }, second.id, second.reviewVersion, 'revised').uncertain);
});

test('only a local request to the selected workspace can read decision context', async t => {
  const { read, gateTime } = await fixture(t);
  await read({}, 403, { origin: 'https://another.example' });
  await read({ at: new Date(gateTime + 600_001).toISOString() }, 400);
  const fallback = await fixture(t, { fallback: true });
  await fallback.read({}, 409);
});

test('a conflicting approved header blocks only its own project and topic', async t => {
  const { file, read } = await fixture(t);
  await file('test-book', 'Book report', { repositories: ['app'] });
  await file('test-art', 'Art report', { project: 'art', repositories: ['app'] });
  await file('test-keep', 'Art notes', { project: 'art', topic: 'notes', repositories: ['app'] });
  await file('test-bad', 'New report', { project: 'art', title: 'Different title', replaces: 'test-art' });
  const result = await read();
  assert.deepEqual(result.effective.map(r => r.current?.id).filter(Boolean).sort(), ['test-book', 'test-keep']);
  assert.ok(result.rows.some(row => row.id === 'test-bad' && row.problem));
  assert.match(result.sourceErrors.evidence, /art.*report/);
  const books = await read({ project: 'books' });
  assert.deepEqual(books.sourceErrors, {});
  assert.equal(books.effective[0].current.id, 'test-book');
  const art = await read({ project: 'art' });
  assert.ok(art.rows.some(row => row.id === 'test-bad' && row.problem));
  assert.ok(!art.effective.some(row => row.topic === 'report' && row.current));
});

test('a decision withdrawn before its start never supersedes its predecessor', async t => {
  const { file, read, gateTime, data } = await fixture(t);
  await file('test-first', 'Existing report');
  await file('test-later', 'Proposed report', { replaces: 'test-first', effective: new Date(gateTime + 10000).toISOString() });
  transitionRecord(data, { id: 'test-later', to: 'void', by: 'test_owner', why: 'Withdrawn before rollout' });
  const context = await read();
  assert.deepEqual(context.sourceErrors, {});
  assert.deepEqual(context.effective.map(row => row.current.id), ['test-first', 'test-first']);
  assert.equal(context.rows.find(r => r.id === 'test-first').replacedBy, undefined);
  assert.equal(context.rows.find(r => r.id === 'test-later').scope.neverEffective, true);
});

test('an approved document in another workspace cannot supply a scope or a decision', async t => {
  const { file, read } = await fixture(t);
  await file('test-other', 'Foreign approval', { workspace: 'another' });
  const context = await read();
  assert.deepEqual(context.effective, []);
  assert.ok(context.sourceErrors.evidence);
  assert.ok(context.rows.find(r => r.id === 'test-other').problem);
});

test('a refusal and a revision request leave the previous approval in place without appearing open', async t => {
  const { file, read } = await fixture(t);
  await file('test-original', 'Original');
  await file('test-kill', 'Declined', { replaces: 'test-original' }, { outcome: 'kill' });
  await file('test-revise', 'Edit', { replaces: 'test-original' }, { outcome: 'revise' });
  const result = await read();
  assert.deepEqual(result.effective.map(r => r.current.id), ['test-original', 'test-original']);
  assert.deepEqual(result.sourceErrors, {});
  assert.equal(result.rows.find(r => r.id === 'test-kill').state, 'kill');
  assert.equal(result.rows.find(r => r.id === 'test-revise').state, 'revise');
  assert.equal(result.unscopedOpen, 0);
});

test('History distinguishes a partial replacement, a future change and a full replacement', async t => {
  const { file, read, gateTime } = await fixture(t);
  await file('test-first', 'First');
  await file('test-second', 'Second', { replaces: 'test-first', repositories: ['app'], effective: new Date(gateTime + 1000).toISOString() });
  await file('test-third', 'Third', { replaces: 'test-second', repositories: ['app'], effective: new Date(gateTime + 2000).toISOString() });
  await file('test-next', 'Next', { replaces: 'test-third', repositories: ['app'], effective: new Date(gateTime + 700000).toISOString() });
  const result = await read();
  const state = id => result.rows.find(r => r.id === id).state;
  assert.equal(state('test-first'), 'partly_replaced');
  assert.equal(state('test-second'), 'replaced');
  assert.equal(state('test-third'), 'open');
  assert.equal(state('test-next'), 'scheduled');
  assert.equal((await read({ state: 'replaced' })).total, 1);
});

test('stale approvals stop every project even if the selected topic is otherwise intact', async t => {
  const { data, file, read } = await fixture(t);
  await file('test-one', 'Current');
  const saved = join(data, 'vision-state.json');
  writeFileSync(saved, readFileSync(saved, 'utf8') + '\n');
  const context = await read({ project: 'books' });
  assert.ok(context.sourceErrors.approvals);
  assert.deepEqual(context.effective, []);
});

for (const outcome of ['kill', 'revise']) {
  test('a ' + outcome + ' for a different revision cannot hold another project or decide this record', async t => {
    const { file, read } = await fixture(t);
    await file('test-books', 'Book reports');
    await file('test-art', 'Art reports', { project: 'art' });
    await file('test-wrong', 'Changed recommendation', { project: 'art', replaces: 'test-art' }, { outcome, wrong: true });
    const context = await read();
    assert.deepEqual(context.sourceErrors, {});
    assert.deepEqual([...new Set(context.effective.map(r => r.current.id))].sort(), ['test-art', 'test-books']);
    const unmatched = context.rows.find(r => r.id === 'test-wrong');
    assert.equal(unmatched.verified, false);
    assert.notEqual(unmatched.state, outcome);
    assert.match(unmatched.problem, /another version/);
    assert.ok(context.rows.some(r => r.kind === 'approval' && r.state === outcome));
  });
}

test('a mismatched approval holds only the topic named by its saved copy when the original is gone', async t => {
  const { file, read, data } = await fixture(t);
  await file('test-books', 'Book reports');
  await file('test-art', 'Art reports', { project: 'art' });
  await file('test-notes', 'Art notes', { project: 'art', topic: 'notes' });
  await file('test-wrong', 'Wrong version', { project: 'art', replaces: 'test-art' }, { wrong: true });
  rmSync(join(data, '../../docs/test-wrong.md'));
  const books = await read({ project: 'books' });
  assert.deepEqual(books.sourceErrors, {});
  assert.deepEqual(books.effective.map(r => r.current.id), ['test-books', 'test-books']);
  const art = await read({ project: 'art' });
  assert.match(art.sourceErrors.evidence, /art.*report/);
  assert.deepEqual(art.effective.map(r => r.current.id), ['test-notes', 'test-notes']);
  assert.ok(art.rows.find(row => row.id === 'test-wrong').problem.includes('version'));
});

test('a missing gate leaves both projects uncertain when no approved copy can identify its topic', async t => {
  const { file, read, data } = await fixture(t);
  await file('test-books', 'Book reports');
  await file('test-art', 'Art reports', { project: 'art' });
  openRecord(data, { kind: 'decision', id: 'test-gap', title: 'Unknown project', by: 'test_owner',
    keys: { review_gate: 'test-missing', review_version: 'unknown' } });
  for (const project of ['books', 'art']) {
    const context = await read({ project });
    assert.ok(context.sourceErrors.evidence);
    assert.deepEqual(context.effective, []);
  }
});

test('when the approved copy is gone, even a readable working document cannot safely bound a warning', async t => {
  const { file, read, data, store } = await fixture(t);
  await file('test-books', 'Book reports');
  const gate = await file('test-art', 'Art reports', { project: 'art' });
  const state = JSON.parse(readFileSync(join(data, 'vision-state.json'), 'utf8'));
  const approval = state.gates.find(g => g.id === gate.id);
  assert.ok(approval.artifactVersions.answered);
  writeFileSync(join(data, '../../docs/test-art.md'), approval.artifactSnapshot);
  delete approval.artifactTexts;
  delete approval.artifactSnapshot;
  store.replaceState(state);
  const result = await read({ project: 'books' });
  assert.ok(result.sourceErrors.evidence);
  assert.deepEqual(result.effective, []);
});
