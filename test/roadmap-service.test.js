import test from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { roadmapService } from '../lib/roadmap-service.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { attachRoadmapChanges } from '../server/roadmap-changes.js';
import { attachReader } from '../server/roadmap-reader.js';
import { timeline } from '../src/components/roadmap/reader/historyModel.js';
import { writeFeature } from '../lib/feature-json.js';

const first = {
  workspace: 'example',
  project: 'app',
  code: 'ABC-1',
  operation: 'create',
  values: { description: 'Read a plan' },
  reason: 'New scope',
  request: 'one',
};
function fixture(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_roadmap_service_')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'example'),
    source = join(parent, 'archive');
  for (const dir of [root, source]) {
    mkdirSync(join(dir, 'docs/features'), { recursive: true });
    mkdirSync(join(dir, '.compose'));
    writeFileSync(
      join(dir, '.compose/compose.json'),
      JSON.stringify({ workspaceId: 'example', paths: { roadmap: 'docs/ROADMAP.md' }, roadmap: { narrative: true } }),
    );
  }
  writeFileSync(
    join(root, '.compose/roadmap-portfolio.json'),
    JSON.stringify({ version: 1, products: [{ id: 'app', root: '.' }] }),
  );
  const policy = {
    root,
    workspace: 'example',
    actor: 'planner',
    projects: { app: { records: 'docs/features', source } },
  };
  const saved = process.env.COMPOSE_ROADMAP_POLICY;
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(policy);
  t.after(() => {
    if (saved === undefined) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = saved;
  });
  const preview = (c) => roadmapService(root, 'preview', c);
  const apply = (c, digest = preview(c).digest) => roadmapService(root, 'apply', { ...c, digest });
  return { root, parent, source, policy, preview, apply, file: join(root, 'docs/features/ABC-1/feature.json') };
}

test('validated writes preserve metadata, detect competing edits, reject cycles and reverse only exact versions', (t) => {
  const { root, file, apply, preview } = fixture(t);
  const { digest } = preview(first);
  assert.equal(existsSync(file), false);
  const receipt = apply(first, digest);
  assert.deepEqual(apply(first, digest), receipt);
  assert.throws(() => apply({ ...first, reason: 'Forged' }, digest), /conflict/);
  assert.throws(
    () =>
      writeFeature(
        root,
        preview({ ...first, operation: 'edit', request: 'check', values: { priority: 'P0' } }).after,
      ),
    /authority/,
  );
  const second = {
    ...first,
    code: 'ABC-2',
    request: 'two',
    values: { ...first.values, dependencies: [{ to_code: first.code }] },
  };
  const edit = { ...first, request: 'edit', operation: 'edit', values: { priority: 'P1' } };
  const stale = preview(edit);
  apply(second);
  assert.throws(() => apply(edit, stale.digest), /changed/);
  assert.throws(() => preview({ ...edit, values: { dependencies: [{ to_code: second.code }] } }), /ABC-2 waits for ABC-1, ABC-1 waits for ABC-2\./);
  assert.throws(() => preview({ ...edit, values: { status: 'COMPLETE' } }), /approval/);
  const original = JSON.stringify({ ...JSON.parse(readFileSync(file)), metadata: { retain: true } }) + '\n';
  writeFileSync(file, original);
  apply(edit);
  assert.equal(JSON.parse(readFileSync(file)).metadata.retain, true);
  const { values, ...base } = first;
  const undo = { ...base, operation: 'undo', request: 'undo', undo: 'edit' };
  const intended = readFileSync(file, 'utf8');
  writeFileSync(file, intended + ' ');
  assert.throws(() => preview(undo), /changed/);
  writeFileSync(file, intended);
  apply(undo);
  assert.equal(readFileSync(file, 'utf8'), original);
  const snapshot = capture(root);
  assert.equal(snapshot.history.events.length, 4);
  assert.equal(snapshot.history.events[2].id, 'app:ABC-1');
  assert.equal(snapshot.history.events[2].actor, 'planner');
  assert.equal(
    timeline({ ...snapshot.history, revisions: [] }).find((e) => e.sequence === 3).title,
    'Priority changed',
  );
});

test('F-15: a link to an unknown item stays readable, holds no other work and can be removed', (t) => {
  const { root, file, apply, preview } = fixture(t);
  apply(first);
  apply({ ...first, code: 'ABC-2', request: 'two' });
  const record = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...record, links: [{ kind: 'depends_on', to_code: 'GONE-1' }] }, null, 2) + '\n');
  const rows = () => Object.fromEntries(capture(root).data.features.map((row) => [row.id, row.linkFaults]));
  assert.deepEqual(rows(), {
    'app:ABC-1': ['ABC-1 depends on GONE-1, which is not in this roadmap. Remove this link, or add GONE-1.'],
    'app:ABC-2': undefined,
  });
  apply({ ...first, code: 'ABC-2', request: 'other', operation: 'edit', values: { priority: 'P1' } });
  const edit = { ...first, request: 'link', operation: 'edit' };
  const values = (action, code) => ({ dependencyEdit: { action, project: 'app', code } });
  assert.throws(() => preview({ ...edit, values: values('add', 'GONE-2') }), /depends on GONE-2, which is not in this roadmap/);
  apply({ ...edit, values: values('remove', 'GONE-1') });
  assert.deepEqual(rows(), { 'app:ABC-1': undefined, 'app:ABC-2': undefined });
});

test('A03-N2: a refusal says whether the code is taken or not there', (t) => {
  const { apply, preview } = fixture(t);
  assert.throws(() => preview({ ...first, operation: 'edit' }), /ABC-1 is not on the roadmap/);
  apply(first);
  assert.throws(() => preview({ ...first, request: 'again-1' }), /ABC-1 is already on the roadmap\. Choose another code/);
});

test('import pins source and destination, keeps aliases, rejects drift and resumes before and after record rename', (t) => {
  const { apply, preview, source, root, file } = fixture(t);
  const path = join(source, 'docs/ROADMAP.md');
  writeFileSync(path, '### ABC-1a — First\n**Status:** PLANNED\n');
  const command = {
    ...first,
    operation: 'import',
    values: { description: 'First', aliases: ['ABC-1a'] },
    sourceId: 'ABC-1a',
  };
  const before = preview(command);
  writeFileSync(path, readFileSync(path, 'utf8') + '\n');
  assert.throws(() => apply(command, before.digest), /changed/);
  const { digest } = preview(command);
  const result = apply(command, digest);
  const dir = join(root, '.compose/roadmap-changes');
  for (const written of [true, false]) {
    renameSync(join(dir, '0000000001.json'), join(dir, 'pending.json'));
    if (!written) rmSync(file);
    assert.throws(() => capture(root), /changed|Pending/);
    assert.throws(() => apply(first, digest), /retry/);
    assert.deepEqual(apply(command, digest), result);
  }
  assert.deepEqual(capture(root).data.features[0].aliases, ['app:ABC-1a']);
  assert.equal(capture(source).data.features[0].id, 'ABC-1a');
  const { values, ...base } = first;
  apply({ ...base, operation: 'undo', request: 'undo', undo: 'one' });
  assert.equal(existsSync(file), false);
});

test('deny path or role overrides, wrong scope, disabled policy, symlinks and corrupt receipts', (t) => {
  const { preview, apply, root, parent, policy } = fixture(t);
  for (const extra of [
    { actor: 'owner' },
    { root },
    { project: 'other' },
    { workspace: 'other' },
    { code: '../TEST' },
    { values: { approvals: ['yes'] } },
  ])
    assert.throws(() => preview({ ...first, ...extra }));
  delete process.env.COMPOSE_ROADMAP_POLICY;
  assert.throws(() => preview(first), /denied/);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(policy);
  const link = join(root, 'docs/features/ABC-1');
  symlinkSync(parent, link);
  assert.throws(() => preview(first), /location/);
  rmSync(link);
  apply(first);
  writeFileSync(join(root, '.compose/roadmap-changes/0000000001.json'), '{}');
  assert.throws(() => preview(first), /Corrupt/);
});

test(
  'HTTP preview, real MCP apply, HTTP replay and scoped history all share one receipt',
  { timeout: 75_000 },
  async (t) => {
    const { root, parent } = fixture(t);
    const token = randomUUID(),
      saved = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = token;
    t.after(() => {
      if (saved === undefined) delete process.env.COMPOSE_API_TOKEN;
      else process.env.COMPOSE_API_TOKEN = saved;
    });
    const app = express();
    app.use(express.json(), (req, res, next) => {
      req.workspace = { root, id: 'example' };
      next();
    });
    attachReader(app);
    attachRoadmapChanges(app);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    t.after(() => server.close());
    const url = 'http://127.0.0.1:' + server.address().port + '/api/roadmap/';
    const headers = {
      'Content-Type': 'application/json',
      'X-Compose-Workspace-Id': 'example',
      'x-compose-token': token,
    };
    const post = (op, body, h = headers) =>
      fetch(url + op, { method: 'POST', headers: h, body: JSON.stringify(body) });
    assert.equal((await post('preview', first, {})).status, 401);
    assert.equal((await post('preview', first, { ...headers, 'X-Compose-Workspace-Id': 'another' })).status, 409);
    const { digest } = await (await post('preview', first)).json();
    const client = new Client({ name: 'test-roadmap', version: '1' });
    t.after(() => client.close());
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [resolve(import.meta.dirname, '../server/compose-mcp.js')],
      cwd: root,
      env: {
        HOME: parent,
        PATH: process.env.PATH,
        COMPOSE_TARGET: root,
        COMPOSE_ROADMAP_POLICY: process.env.COMPOSE_ROADMAP_POLICY,
      },
      stderr: 'pipe',
    });
    await connectForTest(t, client, transport);
    async function call(name, args) {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    }
    const approved = { ...first, digest };
    assert.equal((await call('roadmap_preview', first)).digest, digest);
    const committed = await call('roadmap_apply', approved);
    assert.deepEqual(await (await post('apply', approved)).json(), committed);
    const { cut } = await (await fetch(url + 'reader', { headers })).json();
    const { events } = await (await fetch(url + 'reader/history?cut=' + cut, { headers })).json();
    assert.equal(events.length, 1);
    assert.equal(events[0].after.title, 'Read a plan');
    const factors = {version:1,remainingMinutes:90,people:['Alex'],risk:'medium'};
    const command = {...first, operation:'edit', request:'factors', values:{planningFactors:factors}};
    const cli = (op, body) => {
      const result = spawnSync(process.execPath,[resolve(import.meta.dirname,'../bin/compose.js'),'roadmap',op],{
        cwd:root, input:JSON.stringify(body),encoding:'utf8',env:{...process.env,HOME:parent}
      });
      assert.equal(result.status,0,result.stderr);
      return JSON.parse(result.stdout);
    };
    const review=await call('roadmap_preview',command);
    assert.deepEqual(cli('preview',command),review);
    assert.deepEqual(await (await post('preview', command)).json(),review);
    const confirmation = {...command,digest:review.digest};
    const savedFactors=cli('apply',confirmation);
    assert.deepEqual(await call('roadmap_apply',confirmation),savedFactors);
    assert.deepEqual(await (await post('apply',confirmation)).json(),savedFactors);
    const stored = await (await fetch(url+'reader',{headers})).json();
    assert.deepEqual(stored.features[0].planningFactors, factors);
    const changes=await (await fetch(url+'reader/history?cut='+stored.cut,{headers})).json();
    assert.deepEqual(changes.events.at(-1).after.planningFactors, factors);

    writeFileSync(join(root,'.compose/roadmap.json'),JSON.stringify({workspaces:[{id:'child',links:['app:ABC-1']}]}));
    const snapshot = await (await fetch(url + 'reader', { headers })).json();
    assert.match(snapshot.features.find(row=>row.id==='app:ABC-1').ownershipHold,/owned by child/);
    const edit = {...first, request:'parent', operation:'edit', values:{priority:'P1'}};
    const rejected = await post('preview', edit);
    assert.equal(rejected.status,400);
    assert.match((await rejected.json()).error,/owned by child/);
    const denied = await client.callTool({name:'roadmap_preview',arguments:edit});
    assert.ok(denied.isError);
    assert.match(denied.content[0].text,/owned by child/);
    assert.deepEqual(await call('roadmap_apply',approved),committed);
  },
);

test('a scenario preserves unrelated links and their notes, checks the selected revision and rejects stale writes', (t) => {
  const { root, apply, preview, file } = fixture(t);
  apply(first);
  const second = { ...first, request: 'two', code: 'ABC-2' };
  apply(second);
  const item = JSON.parse(readFileSync(file));
  item.links.push({ kind: 'related', to_code: 'ABC-2', note: 'Retain this' });
  writeFileSync(file, JSON.stringify(item));
  const command = {
    ...first,
    operation: 'edit',
    revision: capture(root).data.revision,
    request: 'three',
    values: { priority: 'P0', dependencyEdit: { action: 'add', project: 'app', code: 'ABC-2' } },
  };
  const p = preview(command);
  assert.deepEqual(p.after.links, [...item.links, { kind: 'depends_on', to_code: 'ABC-2' }]);
  apply(command, p.digest);
  assert.throws(() => preview({ ...command, request: 'four' }), /revision changed/);
  const remove = {
    ...command,
    revision: capture(root).data.revision,
    request: 'five',
    values: { dependencyEdit: { action: 'remove', project: 'app', code: 'ABC-2' } },
  };
  apply(remove);
  assert.deepEqual(JSON.parse(readFileSync(file)).links, item.links);
});

test('bulk review checks every item, binds the proposal, preserves history and protects undo', (t) => {
  const { root, preview, apply } = fixture(t);
  apply(first);
  apply({ ...first, code: 'ABC-2', request: 'two', values: { description: 'Follow up', priority: 'HIGH' } });
  const bulk = {
    workspace: 'example',
    project: 'app',
    operation: 'bulk-edit',
    codes: ['ABC-1', 'ABC-2'],
    values: { priority: 'P1', commitment: 'active', class: 'fix' },
    reason: 'Queue repairs',
    request: 'repairs',
    revision: capture(root).data.revision,
  };
  const before = capture(root).data.revision;
  const report = preview(bulk);
  assert.equal(report.changes.length, 2);
  assert.equal(report.changes[1].before.priority, 'HIGH');
  assert.equal(report.changes[0].after.class, 'fix');
  assert.equal(capture(root).data.revision, before);
  for (const patch of [
    { codes: ['ABC-1', 'ABC-1'] },
    { codes: ['ABC-1', 'BAD-1'] },
    { values: { status: 'COMPLETE' } },
    { project: 'other' },
    { values: { priority: 'BAD' } },
    { values: { commitment: 'active', status: 'PARKED' } },
  ])
    assert.throws(() => preview({ ...bulk, ...patch }));
  assert.throws(() => apply({ ...bulk, codes: ['ABC-2'] }, report.digest), /changed/);
  assert.throws(() => apply({ ...bulk, reason: 'Different' }, report.digest), /changed/);
  assert.equal(capture(root).data.revision, before);
  const result = apply(bulk, report.digest);
  assert.deepEqual(apply(bulk, report.digest), result);
  const changed = capture(root);
  assert.equal(changed.data.features.filter((f) => f.commitment === 'active').length, 2);
  const changes = timeline({ ...changed.history, revisions: [] }).filter((c) => c.sequence === 3);
  assert.equal(new Set(changes.map((c) => c.key)).size, 2);
  assert.ok(changes.every((c) => c.fields.includes('class')));
  assert.throws(() =>
    preview({
      workspace: 'example',
      project: 'app',
      operation: 'undo',
      request: 'old',
      reason: 'old',
      code: 'ABC-1',
      undo: 'one',
    }),
  );
  const undo = {
    workspace: 'example',
    project: 'app',
    operation: 'bulk-undo',
    undo: bulk.request,
    reason: 'Reconsider',
    request: 'reverse',
  };
  const undoReport = preview(undo);
  assert.equal(undoReport.changes[1].after.priority, 'HIGH');
  apply({ ...first, operation: 'edit', request: 'other', values: { priority: 'LOW' } });
  assert.throws(() => apply(undo, undoReport.digest), /changed/);
  assert.equal(capture(root).data.features.find((f) => f.code === 'ABC-2').priority, 'P1');
});

test('bulk preview skips unchanged records and refuses stale selections before writing', (t) => {
  const { root, preview, apply } = fixture(t);
  apply({ ...first, values: { ...first.values, priority: 'P1' } });
  apply({ ...first, code: 'ABC-2', request: 'two' });
  const cmd = {
    workspace: 'example',
    project: 'app',
    operation: 'bulk-edit',
    codes: ['ABC-1', 'ABC-2'],
    values: { priority: 'P1' },
    reason: 'Triage',
    request: 'skip',
    revision: capture(root).data.revision,
  };
  const report = preview(cmd);
  assert.deepEqual(report.skipped, ['ABC-1']);
  assert.equal(report.changes.length, 1);
  apply({ ...first, operation: 'edit', request: 'intervening', values: { priority: 'P2' } });
  assert.throws(() => apply(cmd, report.digest), /changed/);
  assert.equal(capture(root).data.features.find((f) => f.code === 'ABC-2').priority, undefined);
});

test('bulk grouping validates every parent and a draft cannot merge or retire records', (t) => {
  const { root, preview, apply } = fixture(t);
  apply(first);
  apply({ ...first, request: 'more', code: 'ABC-2' });
  apply({ ...first, request: 'parent', code: 'PLAN-1', values: { description: 'Plan', level: 'initiative' } });
  const command = {
    workspace: 'example', project: 'app', request: 'group', operation: 'bulk-edit',
    codes: ['ABC-1', 'ABC-2'], values: { parent: 'PLAN-1' }, reason: 'Plan together',
    revision: capture(root).data.revision,
  };
  for (const values of [{ parent: 'ABC-2' }, { status: 'SUPERSEDED' }, { aliases: ['OTHER-1'] }])
    assert.throws(() => preview({ ...command, values }));
  assert.throws(() => preview({ ...command, codes: Array.from({ length: 101 }, (_, i) => 'ABC-' + i) }));
  apply(command);
  const children = capture(root).data.features.filter((f) => f.itemParent === 'app:PLAN-1');
  assert.deepEqual(children.map((f) => f.code).sort(), command.codes);
});

test('approved consolidation preserves provenance, rewires inputs and consumers, and undoes exactly', (t) => {
  const { root, apply, preview } = fixture(t);
  apply(first);
  const add = (code, deps = []) =>
    apply({
      ...first,
      code,
      request: code,
      values: { description: code, dependencies: deps.map((to_code) => ({ to_code })) },
    });
  add('BASE-1');
  add('OTHER-1', ['BASE-1']);
  add('CHILD-1', ['OTHER-1']);
  const snap = () => capture(root).data;
  const before = snap();
  const cmd = {
    workspace: 'example',
    project: 'app',
    request: 'merge',
    reason: 'Same outcome',
    operation: 'bulk-edit',
    revision: before.revision,
    codes: ['ABC-1', 'OTHER-1'],
    values: { consolidateInto: 'ABC-1' },
  };
  const plan = preview(cmd);
  assert.equal(plan.changes.length, 3);
  assert.equal(before.revision, snap().revision);
  assert.throws(() => apply({ ...cmd, values: { consolidateInto: 'OTHER-1' } }, plan.digest), /changed/);
  assert.throws(() => preview({ ...cmd, values: { consolidateInto: 'OTHER-1', status: 'PARKED' } }));
  apply(cmd, plan.digest);
  const rows = snap().features;
  assert.deepEqual(rows.find((r) => r.code === 'ABC-1').depends_on, ['app:BASE-1']);
  assert.deepEqual(rows.find((r) => r.code === 'CHILD-1').depends_on, ['app:ABC-1']);
  assert.equal(rows.find((r) => r.code === 'OTHER-1').status, 'SUPERSEDED');
  apply({
    workspace: 'example',
    project: 'app',
    request: 'undo-merge',
    reason: 'Restore',
    operation: 'bulk-undo',
    undo: 'merge',
  });
  assert.deepEqual(
    snap().features.map((r) => [r.id, r.status, r.depends_on]),
    before.features.map((r) => [r.id, r.status, r.depends_on]),
  );
});
test('whole group promotion exceeds a page and 100 picks but stays scoped, reversible and revision-bound', (t) => {
  const { root, preview, apply } = fixture(t);
  for (let i = 0; i < 105; i++) {
    const code = 'GROUP-' + i,
      dir = join(root, 'docs/features', code);
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'feature.json'),
      JSON.stringify({
        code,
        description: 'Grouped work',
        level: 'feature',
        status: i === 0 ? 'COMPLETE' : 'PLANNED',
        links: [],
      }),
    );
  }
  const before = capture(root).data;
  const cmd = {
    workspace: 'example',
    project: 'app',
    request: 'promote',
    reason: 'Next group',
    operation: 'bulk-edit',
    revision: before.revision,
    groups: ['app'],
    values: { commitment: 'active' },
  };
  assert.throws(() => preview({ ...cmd, groups: ['other'] }));
  assert.throws(() => preview({ ...cmd, values: { status: 'PARKED' } }));
  const proposal = preview(cmd);
  assert.equal(proposal.changes.length, 104);
  apply(cmd, proposal.digest);
  assert.equal(capture(root).data.features.filter((r) => r.commitment === 'active').length, 104);
  assert.throws(() => preview({ ...cmd, request: 'stale' }), /revision/);
  apply({
    workspace: 'example',
    project: 'app',
    request: 'undo-group',
    reason: 'Restore',
    operation: 'bulk-undo',
    undo: 'promote',
  });
  assert.equal(capture(root).data.features.filter((r) => r.commitment === 'active').length, 0);
});

test('combined roadmap approvals bind the membership and only edit parent integration records', t => {
  const { root, file, preview, apply } = fixture(t);
  const manifest = join(root, '.compose/roadmap.json');
  const bind = (integrationItems, links = [], child = 'child') =>
    writeFileSync(manifest, JSON.stringify({ workspaces: [{ id: child, links }], integrationItems }));
  const a = 'app:ABC-1', b = 'app:ABC-2';
  const old = preview(first);
  bind([a], [b]);
  assert.throws(() => apply(first, old.digest), /Preview changed/);
  assert.equal(existsSync(file),false);
  const approved = preview(first);
  bind([a], [b], 'other');
  assert.throws(() => apply(first, approved.digest), /Preview changed/);
  bind([a], [b]);
  const receipt = apply(first, approved.digest);
  const before = readFileSync(file);
  assert.throws(() => preview({...first, code:'ABC-2', request:'child'}), /owned by child/);
  assert.throws(() => preview({...first, code:'ABC-3', request:'unknown'}), /integration item/);
  bind([b],[a]);
  const edit = {...first, operation:'edit', request:'edit', values:{priority:'P1'}};
  assert.throws(() => preview(edit), /owned by child/);
  assert.deepEqual(apply(first,approved.digest),receipt);
  assert.deepEqual(readFileSync(file),before);
  writeFileSync(manifest, '{}');
  assert.throws(() => preview(edit), /membership/);
  assert.deepEqual(readFileSync(file),before);
});

test('a mixed batch or undo cannot change a child even if the membership changed after approval', t => {
  const { root, file, preview, apply } = fixture(t);
  apply(first);
  apply({...first,request:'two',code:'ABC-2'});
  const set = (ids, links=[]) => writeFileSync(join(root,'.compose/roadmap.json'), JSON.stringify({
    workspaces:[{id:'child',links}],integrationItems:ids
  }));
  const a='app:ABC-1', b='app:ABC-2';
  set([a,b]);
  const cmd={workspace:'example',project:'app',operation:'bulk-edit',codes:['ABC-1','ABC-2'],
    values:{priority:'P1'},reason:'Triage',request:'batch',revision:capture(root).data.revision};
  const prior = readFileSync(file);
  const {digest}=preview(cmd);
  set([a,b,'app:ABC-3']);
  assert.throws(()=>apply(cmd,digest),/Preview changed/);
  set([a],[b]);
  assert.throws(()=>apply(cmd,digest),/owned by child/);
  assert.deepEqual(readFileSync(file),prior);
  set([a,b]);
  apply(cmd,digest);
  const undo={workspace:'example',project:'app',operation:'bulk-undo',undo:'batch',reason:'Undo triage',request:'reverse'};
  const reversal=preview(undo);
  set([b],[a]);
  assert.throws(()=>apply(undo,reversal.digest),/owned by child/);
  assert.equal(JSON.parse(readFileSync(file)).priority,'P1');
  set([a,b]);
  apply(undo,reversal.digest);
  assert.deepEqual(readFileSync(file),prior);
});

test('legacy repair, record and completion entry points respect explicit local ownership before writing', async t=>{
 const {source}=fixture(t);
 const {setRoadmapRowStatus}=await import('../lib/feature-writer.js');
 const {completionGate}=await import('../lib/completion-gate.js');
 const {withOwnership}=await import('../lib/roadmap-reader/membership.js');
 const manifest=join(source,'.compose/roadmap.json');
 const config={workspaces:[{id:'child',links:['ABC-1']}],integrationItems:['ABC-2']};
 writeFileSync(manifest,JSON.stringify(config));
 const feature={code:'ABC-1',status:'PLANNED',description:'Parent reference'};
 const data={features:[{id:'ABC-1'},{id:'ABC-2'},{id:'ABC-3'}]};
 const view=withOwnership(source,data);
 assert.match(view.features[0].ownershipHold,/owned by child/);
 assert.equal(view.features[1].ownershipHold,undefined);
 assert.match(view.features[2].ownershipHold,/integration item/);
 assert.equal(data.features[0].ownershipHold,undefined);
 assert.throws(()=>writeFeature(source,feature),/owned by child/);
 await assert.rejects(setRoadmapRowStatus(source,{code:feature.code,status:'BLOCKED'}),/owned by child/);
 const completion=await completionGate({featureCode:feature.code,workspaceRoot:source});
 assert.equal(completion.ok,false);
 assert.match(completion.reasons.join(' '),/owned by child/);
 assert.equal(existsSync(join(source,'docs/features/ABC-1')),false);
 writeFeature(source,{...feature,code:'ABC-2'});
 assert.equal(existsSync(join(source,'docs/features/ABC-2/feature.json')),true);
 writeFileSync(manifest,'{');
 assert.ok(withOwnership(source,data).features.every(row=>row.ownershipHold));
});

test('pending writes from before a transfer can only resume under the original approved membership', t => {
  const { root,file,apply,preview }=fixture(t);
  const config=join(root,'.compose/roadmap.json');
  const member={workspaces:[{id:'child'}],integrationItems:['app:ABC-1']};
  writeFileSync(config,JSON.stringify(member));
  const {digest}=preview(first);
  const receipt=apply(first,digest);
  const dir=join(root,'.compose/roadmap-changes');
  const pending=join(dir,'pending.json');
  renameSync(join(dir,'0000000001.json'),pending);
  rmSync(file);
  const intent=readFileSync(pending);
  writeFileSync(config,JSON.stringify({workspaces:[{id:'child',links:['app:ABC-1']}]}));
  assert.throws(()=>apply(first,digest),/owned by child/);
  assert.equal(existsSync(file), false);
  assert.deepEqual(readFileSync(pending),intent);
  writeFileSync(config,JSON.stringify(member));
  assert.deepEqual(apply(first,digest),receipt);
  assert.equal(existsSync(pending), false);
});

test('an interrupted batch retains both images until the exact membership is restored', t => {
  const { root, file, apply, preview } = fixture(t);
  apply(first);
  apply({...first, request:'two',code:'ABC-2'});
  const manifest = join(root,'.compose/roadmap.json');
  const set = (items,links=[]) => writeFileSync(manifest,JSON.stringify({
    workspaces:[{id:'child',links}],integrationItems:items
  }));
  const a='app:ABC-1', b='app:ABC-2';
  set([a,b]);
  const cmd={workspace:'example',project:'app',operation:'bulk-edit',codes:['ABC-1','ABC-2'],
    values:{priority:'P1'},reason:'Triage',request:'batch',revision:capture(root).data.revision};
  const {digest}=preview(cmd);
  const second = join(root,'docs/features/ABC-2/feature.json');
  const prior = readFileSync(second);
  apply(cmd,digest);
  const changed = readFileSync(file);
  const dir=join(root,'.compose/roadmap-changes');
  const pending=join(dir,'pending.json');
  renameSync(join(dir,'0000000003.json'),pending);
  writeFileSync(second,prior);
  const intent=readFileSync(pending);
  for(const setup of [()=>set([b],[a]),()=>set([a,b,'app:ABC-3']),()=>rmSync(manifest)]){
    setup();
    assert.throws(()=>apply(cmd,digest), /membership|owned by child/);
    assert.throws(()=>capture(root,{readOnly:false}), /membership|owned by child/);
    assert.deepEqual(readFileSync(file),changed);
    assert.deepEqual(readFileSync(second),prior);
    assert.deepEqual(readFileSync(pending),intent);
  }
  set([a,b]);
  capture(root,{readOnly:false});
  assert.equal(existsSync(pending),false);
  assert.notDeepEqual(readFileSync(file),changed);
  apply(cmd,digest);
  assert.deepEqual(readFileSync(file),changed);
});

test('archived child prerequisites and full length codes use the same ownership rules as current rows',async t=>{
  const {root}=fixture(t);
  const {withOwnership, ownership}=await import('../lib/roadmap-reader/membership.js');
  const manifest=join(root,'.compose/roadmap.json');
  const declare=(id,code)=>writeFileSync(manifest,JSON.stringify({
    workspaces:[{id,links:['app:ARCH-1']}],integrationItems:[code]
  }));
  const id='app:'+'A'.repeat(160);
  declare('child',id);
  const rows=withOwnership(root,{features:[{id}],references:[{id:'app:ARCH-1',archived:true}]});
  assert.equal(rows.features[0].ownershipHold,undefined);
  assert.match(rows.references[0].ownershipHold,/owned by child/);
  declare('child',id+'X');
  assert.throws(()=>ownership(root), /Invalid/);
  declare('x'.repeat(129),id);
  assert.throws(()=>ownership(root), /Invalid/);
});

test('factor changes are versioned, reversible and validated before writing', t => {
  const {root, file, apply, preview} = fixture(t);
  apply(first);
  const original = readFileSync(file, 'utf8');
  const revision = capture(root).data.revision;
  const factors = {version:1, estimateMinutes:240, remainingMinutes:60, people:['Jules'], files:['ui/src/main.js'],
    risk:'high', release:'hold', start:'2027-01-01', end:'2027-01-05'};
  const change = {...first, request:'edit-factors', operation:'edit', revision, values:{planningFactors:factors}};
  const report = preview(change);
  assert.deepEqual(report.after.planningFactors, factors);
  assert.equal(readFileSync(file,'utf8'),original);
  for (const bad of [{version:2}, {version:1}, {...factors, end:'2026-11-01'}, {...factors, start:'2027-02-29'},
    {...factors, estimateMinutes:-1}, {...factors, remainingMinutes:1.5}, {...factors, files:['../a']},
    {...factors, files:['/a']}, {...factors, files:['a/../b']}, {...factors, files:['a//b']},
    {...factors, people:['Jules','jules']}, {...factors, people:[' ']}, {...factors, people:[]},
    {...factors, release:'go'}, {...factors, risk:1}, {...factors, launch:true}]) {
    assert.throws(()=>preview({...change,values:{planningFactors:bad}}),undefined,JSON.stringify(bad));
  }
  assert.throws(()=>apply({...change,values:{planningFactors:{...factors,remainingMinutes:30}}},report.digest));
  const receipt=apply(change,report.digest);
  assert.deepEqual(apply(change,report.digest),receipt);
  const read = capture(root);
  assert.notEqual(read.data.revision,revision);
  assert.deepEqual(read.data.features[0].planningFactors, factors);
  assert.equal(read.data.features[0].status,'PLANNED');
  assert.equal(read.data.features[0].commitment,'backlog');
  assert.throws(()=>preview({...change, request:'stale'}),/revision changed/);
  const undo = {...first, operation:'undo', request:'undo-factors',undo:change.request};
  delete undo.values;
  apply(undo);
  assert.equal(readFileSync(file, 'utf8'), original);
});
