// Review once through the three project-scoped adapters. Only the explicit
// apply may write. The test uses a disposable portfolio and the real MCP server.
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';
import { attachRoadmapChanges } from '../server/roadmap-changes.js';
import { serve, TOKEN } from './helpers/research-project.js';
import { filing, filingProject, weekly, workspace } from './helpers/filing-project.js';

// Compose CLI with the caller's current project as its workspace.
function cli(root, action, command) {
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, '../bin/compose.js'), 'roadmap', action], {
    cwd: root, input: JSON.stringify(command), encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME: root },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// The same configured project, through a separate MCP process.
async function mcp(t, root) {
  const client = new Client({ name: 'test-proposal-review', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dirname, '../server/compose-mcp.js')], cwd: root,
    env: { HOME: root, PATH: process.env.PATH, COMPOSE_TARGET: root,
      COMPOSE_ROADMAP_POLICY: process.env.COMPOSE_ROADMAP_POLICY }, stderr: 'pipe',
  });
  await connectForTest(t, client, transport);
  const { tools } = await client.listTools();
  for (const name of ['roadmap_preview', 'roadmap_apply']) {
    const tool = tools.find(row => row.name === name);
    assert.ok(tool.inputSchema.properties.operation.enum.includes('file-proposal'));
  }
  return async (action, args) => {
    const result = await client.callTool({ name: 'roadmap_' + action, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
}

async function desktop(t, root) {
  const old = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = TOKEN;
  t.after(() => {
    if (old === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = old;
  });
  const host = await serve({ id: workspace, root, dataDir: resolve(root, '.compose/data') }, { extra: attachRoadmapChanges });
  t.after(() => host.close());
  return async (action, body, id = workspace) => {
    const response = await fetch(host.origin + '/api/roadmap/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, 'x-compose-token': TOKEN },
      body: JSON.stringify(body),
    });
    if (id !== workspace) return response.status;
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
}

test('CLI, desktop and MCP share the exact preview, writes and retry after a new process', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const post = await desktop(t, p.root);
  const call = await mcp(t, p.root);
  const data = filing(saved, 'data');
  const preview = cli(p.root, 'preview', data);
  assert.deepEqual(await call('preview', data), preview);
  assert.deepEqual(await post('preview', data), preview);
  assert.deepEqual(p.events(), []);
  const accepted = { ...data, digest: preview.digest };
  assert.equal(await post('apply', accepted, 'another'), 409);
  assert.deepEqual(p.events(), []);
  const first = await post('apply', accepted);
  assert.deepEqual(await call('apply', accepted), first);
  assert.deepEqual(cli(p.root, 'apply', accepted), first);
  const app = filing(saved, 'app');
  const next = await call('preview', app);
  assert.deepEqual(await post('preview', app), next);
  assert.deepEqual(next.outputs, weekly.outputs);
  const second = { ...app, digest: next.digest };
  const receipt = await call('apply', second);
  assert.deepEqual(await post('apply', second), receipt);
  assert.deepEqual(cli(p.root, 'apply', second), receipt);
  assert.deepEqual(receipt.pending, []);
  assert.equal(p.events().length, 2);
});

test('reopening the proposal names each verified receipt and the outstanding owner even after restart', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const path = '/proposals/' + encodeURIComponent(saved.id) + '?revision=' + saved.revision;
  const project = { id: workspace, root: p.root, dataDir: resolve(p.root, '.compose/data') };
  const reopen = async (partial = false) => {
    const host = await serve(project);
    try {
      const response = await host.get(path);
      assert.equal(response.status, 200);
      assert.equal(response.body.selected.revision, saved.revision);
      const { selected, remaining, filing } = response.body;
      assert.equal(Object.hasOwn(filing, 'remaining'), false);
      if (partial) {
        const { content } = selected;
        assert.deepEqual(remaining, { ...content, items: [content.items[0]] });
        assert.deepEqual(remaining.items[0].needs, [weekly.items[1].id]);
        assert.doesNotMatch(JSON.stringify(remaining), /feature\.json|fingerprint|"before":/);
      } else assert.equal(Object.hasOwn(response.body, 'remaining'), false);
      return response.body.filing;
    } finally { host.close(); }
  };
  const start = await reopen();
  assert.deepEqual(start.projects.map(({ project, count }) => [project, count]), [['data', 1], ['app', 2]]);
  assert.deepEqual(start.projects[1].needs, [{ project: 'data', work: 'READ-1' }]);
  assert.deepEqual(start.receipts, []);
  const data = filing(saved, 'data'), app = filing(saved, 'app');
  const first = p.apply(data, p.preview(data).digest);
  const partial = await reopen(true);
  assert.deepEqual(partial.receipts, [first.receipt]);
  assert.deepEqual(partial.pending, ['app']);
  assert.doesNotMatch(JSON.stringify(partial), /feature\.json|fingerprint|Weekly totals|before|Count a repeated/);
  const last = p.apply(app, p.preview(app).digest);
  const done = await reopen();
  assert.deepEqual(done.pending, []);
  assert.deepEqual(done.receipts, [first.receipt, last.receipt]);
  assert.equal(done.storage, 'local');
  assert.equal(p.events().length, 2);
});

test('an unreadable journal leaves the selected draft readable without implying an empty history', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data');
  p.apply(data, p.preview(data).digest);
  const { writeFileSync, readFileSync } = await import('node:fs');
  const receipt = resolve(p.root, '.compose/roadmap-changes/0000000001.json');
  const broken = readFileSync(receipt, 'utf8').replace('reviewer', 'unknown');
  writeFileSync(receipt, broken);
  const host = await serve({ id: workspace, root: p.root, dataDir: resolve(p.root, '.compose/data') });
  t.after(() => host.close());
  const { status, body } = await host.get('/proposals/' + encodeURIComponent(saved.id));
  assert.equal(status, 200);
  assert.equal(body.selected.revision, saved.revision);
  assert.equal(body.filing.receipts, undefined);
  assert.match(body.filing.hold, /history|receipt/i);
  assert.equal(readFileSync(receipt, 'utf8'), broken);
});

test('an interrupted approved write can be read and explicitly recovered without a replacement approval', async t => {
  const p = filingProject(t);
  const saved = await p.save(weekly);
  const data = filing(saved, 'data');
  const approved = { ...data, digest: p.preview(data).digest };
  const receipt = p.apply(data, approved.digest);
  const { renameSync, existsSync } = await import('node:fs');
  const pending = resolve(p.root, '.compose/roadmap-changes/pending.json');
  renameSync(resolve(p.root, '.compose/roadmap-changes/0000000001.json'), pending);
  const host = await serve({ id: workspace, root: p.root, dataDir: resolve(p.root, '.compose/data') });
  t.after(() => host.close());
  const path = '/proposals/' + encodeURIComponent(saved.id);
  const read = async () => (await host.get(path)).body.filing;
  const status = await read();
  assert.match(status.hold, /interrupted/);
  assert.deepEqual(status.receipts, []);
  assert.deepEqual(status.recovery, approved);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...p.policy, projects: {} });
  assert.equal((await read()).recovery, undefined);
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(p.policy);
  assert.throws(() => p.apply({ ...data, request: 'other' }, approved.digest), /exact approved request/);
  assert.equal(existsSync(pending), true);
  assert.deepEqual(p.apply(data, approved.digest), receipt);
  assert.deepEqual((await read()).receipts, [receipt.receipt]);
  assert.equal(existsSync(pending), false);
});
