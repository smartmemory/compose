import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';
import { attachIdeaboxRoutes } from '../server/ideabox-routes.js';
import { LocalFluidProvider } from '../lib/fluid/local-provider.js';
import { runIdeaboxCommand } from '../lib/ideabox-cli.js';
import { parseIdeabox } from '../lib/ideabox.js';

const input = { workspace: 'test-capture', title: 'Read the source', source: 'research', author: 'editor',
  uncertainty: 'How many examples?', requestKey: 'retry-one', cluster: 'Research', tags: ['docs'] };

async function setup(t) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_capture_')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, input.workspace);
  for (const dir of ['.compose/data', 'docs/product']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: input.workspace,
    project: { name: 'capture', modules: [], lanes: [] }, capabilities: { phaseScopedTools: false } }));
  const app = express();
  app.use(express.json());
  attachIdeaboxRoutes(app, { getProjectRoot: () => root });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/ideabox/ideas';
  const post = async (body, header = input.workspace) => {
    const res = await fetch(url, { method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Compose-Workspace-Id': header }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const open = () => new LocalFluidProvider().init(root);
  return { root, parent, post, open };
}

test('a lost reply and concurrent retries produce one record and one creation event even after later edits', async t => {
  const { open, post, root } = await setup(t);
  const replies = await Promise.all(Array.from({ length: 5 }, () => post(input)));
  for (const { status, body } of replies) {
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(body.id, 'IDEA-1');
    assert.equal(body.author, input.author);
    assert.equal(body.uncertainty, input.uncertainty);
  }
  assert.equal(replies.filter(r => r.body.replayed === false).length, 1);
  const p = await open();
  assert.equal((await p.readEvents('IDEA-1')).length, 1);
  await p.updateRecord('IDEA-1', { title: 'Later edit', priority: 'P1' });
  const retry = (await post(input)).body;
  assert.equal(retry.title, 'Later edit');
  assert.equal(retry.priority, 'P1');
  assert.equal(retry.replayed, true);
  assert.equal((await post({ ...input, cluster: 'Different' })).status, 409);
  assert.equal((await post({ ...input, author: 'another' })).status, 409);
  assert.equal((await post(input, 'another')).status, 409);
  assert.equal((await post({ ...input, workspace: 'other' })).status, 409);
  assert.equal((await post({ ...input, requestKey: 'bad' })).status, 400);
  assert.equal((await post({ ...input, status: 'PROMOTED' })).status, 400);
  assert.equal((await p.listRecords({ kind: 'cluster' })).length, 1);
  assert.equal((await p.listRecords({ kind: 'idea' })).length, 1);
  assert.equal((await post({ ...input, requestKey: 'second-key' })).body.id, 'IDEA-2');
  const text = readFileSync(join(root, 'docs/product/ideabox.md'), 'utf8');
  assert.deepEqual(parseIdeabox(text).ideas.map(i => i.title), ['Later edit', input.title]);
  assert.doesNotMatch(text, /retry-one|second-key/);
});

test('CLI, HTTP and orchestrator MCP recognize the same original capture across processes', async t => {
  const { root, parent, open, post } = await setup(t);
  const session = async profile => {
    const client = new Client({ name: 'test-capture', version: '1' });
    t.after(() => client.close());
    const transport = new StdioClientTransport({
      command: process.execPath, cwd: parent, args: [resolve('server/compose-mcp.js')],
      env: { HOME: parent, PATH: process.env.PATH, COMPOSE_TARGET: root, COMPOSE_SESSION_PROFILE: profile }, stderr: 'pipe',
    });
    await connectForTest(t, client, transport);
    return client;
  };
  const reviewer = await session('reviewer');
  const call = client => client.callTool({ name: 'capture_idea', arguments: input });
  assert.equal((await call(reviewer)).isError, true);
  assert.deepEqual(await (await open()).listRecords(), []);
  const orchestrator = await session('orchestrator');
  assert.ok((await orchestrator.listTools()).tools.some(tool => tool.name === 'capture_idea'));
  const reply = await call(orchestrator);
  assert.ok(!reply.isError, reply.content[0].text);
  assert.equal(JSON.parse(reply.content[0].text).id, 'IDEA-1');
  assert.equal(await runIdeaboxCommand(root, ['add', input.title, '--source', input.source, '--tags', 'docs',
    '--cluster', input.cluster, '--author', input.author, '--uncertainty', input.uncertainty, '--request-key', input.requestKey]), 0);
  assert.equal((await post(input)).body.replayed, true);
  const p = await open();
  assert.equal((await p.listRecords({ kind: 'idea' })).length, 1);
  assert.equal((await p.getRecord('IDEA-1')).provenance.origin, 'mcp:compose');
  assert.equal((await p.readEvents('IDEA-1')).length, 1);
});

test('a rejected capture leaves no group and nullable legacy fields still work', async t => {
  const { open, post } = await setup(t);
  for (const field of ['source', 'cluster', 'tags', 'author']) {
    const value = 'example\n#### IDEA-3 - second heading';
    assert.equal((await post({ ...input, [field]: field === 'tags' ? [value] : value })).status, 400);
  }
  assert.deepEqual(await (await open()).listRecords(), []);
  const reply = await post({ title: 'Legacy', description: null, source: null, tags: null });
  assert.equal(reply.status, 201);
  assert.equal(reply.body.id, 'IDEA-1');
});
