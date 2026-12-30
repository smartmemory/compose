// Recovery can settle existing disk images only. It cannot file a proposal or approve a second project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { filingProject, filing, weekly, workspace } from './helpers/filing-project.js';
import { durability } from '../lib/roadmap-durability.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { journal } from '../lib/roadmap-journal.js';
import { attachReader } from '../server/roadmap-reader.js';
import { attachRoadmapChanges } from '../server/roadmap-changes.js';
import { serve, TOKEN } from './helpers/research-project.js';

async function interrupted(t, installed) {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data'), app = filing(saved, 'app');
  const first = p.apply(data, p.preview(data).digest).receipt;
  const original = readFileSync(p.file('app', 'SHOW-1'));
  const approved = p.apply(app, p.preview(app).digest).receipt;
  const dir = join(p.root, '.compose/roadmap-changes');
  const pending = join(dir, 'pending.json');
  const created = p.file('app', 'CARD-1'), updated = p.file('app', 'SHOW-1');
  const completed = readFileSync(updated);
  renameSync(join(dir, '0000000002.json'), pending);
  if (!installed) writeFileSync(updated, original);
  const snapshot = () => [pending, created, updated, p.file('data', 'READ-1')].map(path => readFileSync(path));
  return { p, saved, first, approved, original, completed, pending, created, updated, snapshot };
}

for (const installed of [false, true]) {
  for (const change of ['actor', 'unrelated project', 'missing draft', 'unreadable draft']) {
    test('explicit recovery ' + (installed ? 'keeps the complete filing' : 'undoes only the partial filing') + ' after a change to ' + change, async t => {
      const { p, first, approved, original, completed, pending, created, updated, snapshot } = await interrupted(t, installed);
      const store = join(p.root, '.compose/data/records.json');
      if (change === 'missing draft') renameSync(store, store + '.saved');
      if (change === 'unreadable draft') writeFileSync(store, '{');
      if (change === 'actor') p.policy.actor = 'other reviewer';
      if (change === 'unrelated project') p.policy.projects.third = { records: 'third/docs/features' };
      process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(p.policy);
      const before = snapshot();
      assert.throws(() => capture(p.root, { readOnly: true }), /pending|interrupt/i);
      assert.deepEqual(snapshot(), before);
      const result = durability(p.root, 'recover');
      assert.equal(result.receipts, installed ? 2 : 1);
      assert.equal(result.outcome, installed ? 'kept' : 'rolled-back');
      assert.equal(result.checksum, approved.checksum);
      assert.equal(existsSync(pending), false);
      assert.equal(existsSync(created), installed);
      assert.deepEqual(readFileSync(updated), installed ? completed : original);
      assert.equal(p.events()[0].checksum, first.checksum);
      if (installed) {
        assert.equal(p.events()[1].checksum, approved.checksum);
        assert.deepEqual(readFileSync(created), before[1]);
        assert.equal(p.events()[1].actor, 'reviewer');
      }
      if (change === 'missing draft') assert.equal(existsSync(store), false);
      if (change === 'unreadable draft') assert.equal(readFileSync(store, 'utf8'), '{');
      assert.doesNotThrow(() => capture(p.root, { readOnly: true }));
      assert.equal(journal(p.root).events.length, installed ? 2 : 1);
    });
  }
}

for (const reason of ['permission revoked', 'wrong folder', 'independent edit', 'new membership']) {
  test('explicit recovery leaves the journal and every record alone on ' + reason, async t => {
    const { p, updated, snapshot } = await interrupted(t, false);
    if (reason === 'permission revoked') delete p.policy.projects.app;
    if (reason === 'wrong folder') p.policy.projects.app.records = 'data/docs/features';
    if (reason === 'new membership') writeFileSync(join(p.root, '.compose/roadmap.json'),
      JSON.stringify({ workspaces: [{ id: 'child', links: ['app:CARD-1'] }] }));
    if (reason === 'independent edit') {
      const edited = { ...JSON.parse(readFileSync(updated)), description: 'An independent choice' };
      writeFileSync(updated, JSON.stringify(edited));
    }
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(p.policy);
    const before = snapshot();
    assert.throws(() => durability(p.root, 'recover'), /denied|binding|conflict|permission|membership/i);
    assert.deepEqual(snapshot(), before);
    assert.equal(p.events().length, 1);
  });
}

test('the CLI recovers in a moved project only after its new location has been bound', async t => {
  const { p, approved } = await interrupted(t, true);
  const root = p.root + '-moved';
  renameSync(p.root, root);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cli = () => spawnSync(process.execPath, [join(import.meta.dirname, '../bin/compose.js'), 'roadmap', 'durability', 'recover'],
    { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: root }, timeout: 20000 });
  const denied = cli();
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /denied/);
  assert.equal(journal(root).pending.checksum, approved.checksum);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.policy, root });
  const recovered = cli();
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(JSON.parse(recovered.stdout).outcome, 'kept');
  assert.equal(journal(root).events[1].checksum, approved.checksum);
  assert.doesNotThrow(() => capture(root));
});

async function desktop(t, p) {
  const old = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = TOKEN;
  t.after(() => {
    if (old === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = old;
  });
  const host = await serve({ id: workspace, root: p.root, dataDir: join(p.root, '.compose/data') },
    { extra(app) { attachReader(app); attachRoadmapChanges(app); } });
  t.after(() => host.close());
  return {
    read: async () => {
      const response = await fetch(host.origin + '/api/roadmap/reader', { headers: { 'X-Compose-Workspace-Id': workspace } });
      return { status: response.status, body: await response.json() };
    },
    repair: (data, id = workspace, token = TOKEN) => fetch(host.origin + '/api/roadmap/recover-filing', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, 'x-compose-token': token },
      body: JSON.stringify(data),
    }),
    get: host.get,
  };
}

test('the reader names the interrupted project without a draft and recovery rechecks access and the exact intent', async t => {
  const { p, saved, first, approved, snapshot, original, created, updated } = await interrupted(t, false);
  const { read, repair, get } = await desktop(t, p);
  const before = snapshot();
  const permitted = JSON.stringify({ ...p.policy, actor: 'different reviewer' });
  process.env.COMPOSE_ROADMAP_POLICY = permitted;
  const status = (await get('/proposals/' + encodeURIComponent(saved.id))).body.filing;
  assert.equal(status.recovery, undefined, 'do not offer replay of an incompatible command');
  const store = join(p.root, '.compose/data/records.json');
  renameSync(store, store + '.saved');
  const pending = await read();
  assert.equal(pending.body.code, 'FILING_INTERRUPTED');
  const action = { workspace, project: 'app', checksum: approved.checksum };
  assert.deepEqual(pending.body.recovery, action);
  assert.doesNotMatch(JSON.stringify(pending.body), /Weekly totals|actor|fingerprint|before|after/);
  assert.equal((await repair(action, 'different')).status, 409);
  assert.equal((await repair({ ...action, workspace: 'other' })).status, 409);
  assert.equal((await repair(action, workspace, '')).ok, false);
  assert.equal((await repair({ ...action, checksum: first.checksum })).status, 409);
  assert.equal((await repair({ ...action, project: 'data' })).status, 409);
  assert.equal((await repair({ ...action, actor: 'reviewer' })).status, 400);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.policy, projects: {} });
  assert.equal((await read()).body.recovery, undefined);
  assert.equal((await repair(action)).status, 403);
  assert.deepEqual(snapshot(), before);
  process.env.COMPOSE_ROADMAP_POLICY = permitted;
  const response = await repair(action);
  assert.equal(response.status, 200);
  const answer = await response.json();
  assert.deepEqual(answer, { ...action, outcome: 'rolled-back', receipts: 1 });
  assert.equal((await repair(action)).status, 409);
  assert.equal((await read()).status, 200);
  assert.equal(existsSync(store), false);
  assert.equal(existsSync(created), false);
  assert.deepEqual(readFileSync(updated), original);
  assert.deepEqual(p.events().map(row => row.checksum), [first.checksum]);
});
