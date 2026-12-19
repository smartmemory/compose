import test from 'node:test';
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
  assert.throws(() => preview({ ...edit, values: { dependencies: [{ to_code: second.code }] } }), /cycle/);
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
  { timeout: 20000 },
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
