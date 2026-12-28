// F-17: the history of a parent roadmap carries the changes of its members, filtered by project and initiative, record by record.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isolatedGitEnv } from './helpers/git-sandbox.js';
import { attachReader } from '../server/roadmap-reader.js';

const PARENT = 'pair-desk', DESK = 'help-desk', SHOP = 'web-shop';

/** A parent with two members that both hold a SAME-1, and one that is not open here. */
async function family(t, { long = 0, removed = false } = {}) {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'compose-member-history-')));
  const rootOf = (id) => join(tmp, id);
  const put = (id, name, data) => {
    mkdirSync(dirname(join(rootOf(id), name)), { recursive: true });
    writeFileSync(join(rootOf(id), name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const git = (id, day, ...args) => execFileSync('git', ['-C', rootOf(id), '-c', 'user.name=Ann', '-c', 'user.email=ann@example.test',
    '-c', 'commit.gpgsign=false', ...args], { env: { ...isolatedGitEnv(), GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day } });
  const commit = (id, day) => { git(id, day, 'add', '-A'); git(id, day, 'commit', '-qm', day.slice(0, 10)); };
  const record = (id, code, fields) => put(id, `docs/features/${code}/feature.json`,
    { code, description: 'Title ' + code, status: 'PLANNED', level: 'feature', links: [], ...fields });
  for (const id of [PARENT, DESK, SHOP]) {
    put(id, '.compose/compose.json', { workspaceId: id });
    git(id, '2026-01-01T09:00:00Z', 'init', '-q');
  }
  put(PARENT, '.compose/roadmap.json', { workspaces: [DESK, SHOP, 'far-away'].map((id) => ({ id })), integrationItems: ['JOIN-1'] });
  record(PARENT, 'JOIN-1');
  commit(PARENT, '2026-01-01T12:00:00Z');
  for (const id of [DESK, SHOP]) {
    // One member is enrolled (its ids carry its project), the other keeps plain records and the old log.
    if (id === DESK) put(id, '.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'suite', root: '.', projects: [{ id: 'app', records: 'docs/features', resources: [{ kind: 'folder', path: 'docs/features' }] }] }] });
    record(id, 'MAIL', { level: 'initiative' });
    record(id, 'SAME-1', { parent: 'MAIL' });
    record(id, 'OTHER-1');
    commit(id, '2026-01-01T12:00:00Z');
    record(id, 'SAME-1', { parent: 'MAIL', status: id === DESK ? 'IN_PROGRESS' : 'BLOCKED' });
    commit(id, '2026-01-02T12:00:00Z');
    record(id, 'OTHER-1', { status: 'BLOCKED' });
    commit(id, '2026-01-03T12:00:00Z');
  }
  if (removed) {
    rmSync(join(rootOf(DESK), 'docs/features/SAME-1'), { recursive: true });
    commit(DESK, '2026-01-04T12:00:00Z');
  }
  for (let i = 0; i < long; i++) {
    record(DESK, 'OTHER-1', { status: i % 2 ? 'BLOCKED' : 'PLANNED' });
    commit(DESK, new Date(Date.UTC(2026, 1, 1, i)).toISOString());
  }
  put(SHOP, '.compose/data/feature-events.jsonl', JSON.stringify({ ts: '2026-01-02T12:00:00Z', tool: 'set_feature_status', code: 'SAME-1' }));
  const app = express();
  app.use((req, _res, next) => { req.workspace = { id: PARENT, root: rootOf(PARENT) }; next(); });
  attachReader(app, { resolveKnownWorkspace: (id) => ([DESK, SHOP].includes(id) ? { id, root: rootOf(id) } : null) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(tmp, { recursive: true, force: true }); });
  const get = async (path) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + path, { headers: { 'X-Compose-Workspace-Id': PARENT } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const { body: { cut } } = await get('');
  return { tmp, get, cut, history: (query = '') => get('/history?cut=' + cut + query) };
}
/** Every changed item with its project, as "project id newstatus", oldest baseline left out. */
const changes = (body) => (body.members ?? []).flatMap((m) => m.revisions.flatMap((r) =>
  (r.changes ?? []).map((c) => [m.workspace, c.id, c.after?.status].join(' '))));

test('a parent history holds what changed in every open member and names the one that is not open', async (t) => {
  const { history, tmp } = await family(t);
  const { status, body } = await history();
  assert.equal(status, 200);
  assert.deepEqual(changes(body).sort(), [
    DESK + ' app:OTHER-1 BLOCKED', DESK + ' app:SAME-1 IN_PROGRESS', SHOP + ' OTHER-1 BLOCKED', SHOP + ' SAME-1 BLOCKED']);
  assert.deepEqual(body.members.map((m) => [m.workspace, m.events.length, m.hasLog]), [[DESK, 0, false], [SHOP, 1, true]]);
  assert.deepEqual(body.unopened, [{ workspace: 'far-away', reason: 'closed' }]);
  assert.equal(body.members[0].items.find((i) => i.id === 'app:SAME-1').itemParent, 'app:MAIL');
  assert.ok(!JSON.stringify(body).includes(tmp), 'no folder of this machine in the answer');
});

test('the project and the initiative are filters of the server too', async (t) => {
  const { history } = await family(t);
  assert.deepEqual(changes((await history('&project=' + DESK)).body), [DESK + ' app:OTHER-1 BLOCKED', DESK + ' app:SAME-1 IN_PROGRESS']);
  assert.deepEqual(changes((await history('&initiative=MAIL')).body), [DESK + ' app:SAME-1 IN_PROGRESS', SHOP + ' SAME-1 BLOCKED']);
  assert.deepEqual(changes((await history('&initiative=' + encodeURIComponent(DESK + '/app:MAIL'))).body), [DESK + ' app:SAME-1 IN_PROGRESS']);
  assert.deepEqual(changes((await history('&project=' + SHOP + '&item=OTHER-1')).body), [SHOP + ' OTHER-1 BLOCKED']);
  assert.deepEqual(changes((await history('&project=' + DESK + '&item=OTHER-1')).body), [DESK + ' app:OTHER-1 BLOCKED']);
  const own = (await history('&project=' + PARENT)).body;
  assert.deepEqual([own.members, own.revisions.length], [undefined, 1]);
  const unknown = await history('&project=nobody');
  assert.equal(unknown.status, 400);
  for (const name of [PARENT, DESK, SHOP]) assert.ok(unknown.body.error.includes(name));
  const closed = await history('&project=far-away');
  assert.equal(closed.status, 400);
  assert.match(closed.body.error, /Open it in Compose/);
});

/** SAME-1 leaves the enrolled member, as HD-5 did in the acceptance project. */
test('the short code finds an item that has left the roadmap, and a code nobody knows is said (C6-D-9)', async (t) => {
  const { history } = await family(t, { removed: true });
  const gone = DESK + ' app:SAME-1 ';
  for (const asked of ['SAME-1', 'app:SAME-1', DESK + '/SAME-1']) {
    const { body } = await history('&project=' + DESK + '&item=' + encodeURIComponent(asked));
    assert.ok(changes(body).includes(gone), asked + ': ' + changes(body));
    assert.ok(changes(body).every((row) => row.includes('SAME-1')));
    assert.equal(body.note, undefined);
  }
  for (const query of ['&item=NOPE-1', '&project=' + DESK + '&item=NOPE-1', '&item=NOPE-1&since=2026-01-02', '&initiative=NOPE-1']) {
    const { status, body } = await history(query);
    assert.deepEqual([status, changes(body)], [200, []]);
    assert.match(body.note, /"NOPE-1"/, query);
    assert.doesNotMatch(body.note, /undefined|null|error/i);
  }
  // Known, but nothing in these days: that is an answer, not a wrong code.
  const quiet = (await history('&item=OTHER-1&since=2030-01-01')).body;
  assert.deepEqual([changes(quiet), quiet.note], [[], undefined]);
});

test('a short code that means several items is not guessed', async () => {
  const { historyFilter } = await import('../server/roadmap-member-history.js');
  const rows = [{ ts: '2026-01-01T00:00:00Z', id: 'one:HD-5' }, { ts: '2026-01-02T00:00:00Z', id: 'two:HD-5' }];
  const data = { blocks: [], features: [{ id: 'one:HD-1' }] };
  const read = (item, ids = rows.map((r) => r.id)) => historyFilter({ item })(data, undefined, ids);
  assert.deepEqual(read('HD-5').events(rows), []);
  assert.deepEqual(read('HD-5').asked.item.several, ['one:HD-5', 'two:HD-5']);
  assert.deepEqual(read('two:HD-5').events(rows), [rows[1]]);
  assert.deepEqual(read('HD-5', ['two:HD-5']).events(rows), [rows[1]]);
});

test('a member goes on with its own older plans and compares two of its own', async (t) => {
  const { history, get, cut } = await family(t, { long: 55 });
  const [desk] = (await history()).body.members;
  assert.ok(desk.next, 'more than one page');
  assert.equal((await history('&before=' + desk.next)).status, 400, 'a cursor belongs to one project');
  const older = await history('&project=' + DESK + '&before=' + desk.next);
  assert.deepEqual([older.status, older.body.workspace, older.body.revisions[0].sha], [200, DESK, desk.next]);
  const [recent, old] = desk.revisions;
  const plans = '/history/plans?cut=' + cut + '&old=' + old.sha + '&recent=' + recent.sha;
  const pair = await get(plans + '&project=' + DESK);
  assert.equal(pair.status, 200);
  assert.equal(pair.body.readable, true);
  assert.ok(pair.body.later.some((row) => row.id === 'app:SAME-1'));
  assert.equal((await get(plans)).status, 400);
});
