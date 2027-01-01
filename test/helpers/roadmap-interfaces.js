import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './connect-for-test.js';
import { attachRoadmapChanges } from '../../server/roadmap-changes.js';
import { serve, TOKEN } from './research-project.js';
import { workspace } from './filing-project.js';

// Compose CLI with the caller's current project as its workspace.
export function cli(root, action, command) {
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, '../../bin/compose.js'), 'roadmap', action], {
    cwd: root, input: JSON.stringify(command), encoding: 'utf8', timeout: 20000, env: { ...process.env, HOME: root },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// The same configured project, through a separate MCP process.
export async function mcp(t, root, operation='file-proposal') {
  const client = new Client({ name: 'test-proposal-review', version: '1' });
  t.after(() => client.close());
  const transport = new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dirname, '../../server/compose-mcp.js')], cwd: root,
    env: { HOME: root, PATH: process.env.PATH, COMPOSE_TARGET: root,
      COMPOSE_ROADMAP_POLICY: process.env.COMPOSE_ROADMAP_POLICY }, stderr: 'pipe',
  });
  await connectForTest(t, client, transport);
  const { tools } = await client.listTools();
  for (const name of ['roadmap_preview', 'roadmap_apply']) {
    const tool = tools.find(row => row.name === name);
    assert.ok(tool.inputSchema.properties.operation.enum.includes(operation));
  }
  return async (action, args) => {
    const result = await client.callTool({ name: 'roadmap_' + action, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
}

export async function desktop(t, root) {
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
