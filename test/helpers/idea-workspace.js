import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './connect-for-test.js';
import { attachIdeaboxRoutes } from '../../server/ideabox-routes.js';
import { LocalFluidProvider } from '../../lib/fluid/local-provider.js';

export const input = { workspace: 'test-capture', title: 'Read the source', source: 'research', author: 'editor',
  uncertainty: 'How many examples?', requestKey: 'retry-one', cluster: 'Research', tags: ['docs'] };

export async function setup(t) {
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
  const change = async (body, suffix = '', header = input.workspace) => {
    const res = await fetch(url + '/IDEA-1' + suffix, {
      method: suffix ? 'POST' : 'PATCH', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'X-Compose-Workspace-Id': header },
    });
    return { status: res.status, body: await res.json() };
  };
  const read = async () => (await (await fetch(new URL('/api/ideabox', url))).json()).ideas[0];
  return { root, post, open, change, session, read };
}
