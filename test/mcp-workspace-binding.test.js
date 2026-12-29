import './helpers/git-env-scrub.js';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';

// Real JSON-RPC transport and server entrypoint: set_workspace must override
// COMPOSE_TARGET and never emit project-switch diagnostics on protocol stdout.
test('MCP rebind persists beyond the boot target through actual stdio requests', { timeout: 75_000 }, async t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-mcp-binding-'));
  const client = new Client({ name: 'workspace-binding-probe', version: '1' });
  t.after(async () => {
    try { await client.close(); }
    finally { fs.rmSync(parent, { recursive: true, force: true }); }
  });
  // TMPDIR can sit inside another workspace. Give discovery a real boundary
  // containing only this pair, independent of checkout depth and neighbors.
  execFileSync('git', ['init', '-q'], { cwd: parent });
  const roots = ['a', 'b'].map(name => path.join(parent, name));
  for (const [index, root] of roots.entries()) {
    fs.mkdirSync(path.join(root, '.compose/data'), { recursive: true });
    fs.writeFileSync(path.join(root, '.compose/compose.json'), JSON.stringify({ workspaceId: `mcp-${index}`, capabilities: { stratum: false } }));
    fs.writeFileSync(path.join(root, '.compose/data/vision-state.json'), JSON.stringify({ items: [{ id: `item-${index}`, title: `Workspace ${index}`, type: 'feature' }] }));
  }
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve(import.meta.dirname, '../server/compose-mcp.js')], cwd: parent, env: { ...process.env, COMPOSE_TARGET: roots[0] }, stderr: 'pipe' });
  const errors = []; client.onerror = error => errors.push(error.message);
  await connectForTest(t, client, transport);
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(client.getServerVersion(), { name: 'compose', version: pkg.version });
  const invoke = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content.find(c => c.type === 'text').text);
  };
  const { candidates } = await invoke('get_workspace');
  assert.deepEqual(candidates.map(row => [row.id, fs.realpathSync(row.root)]).sort(),
    roots.map((root, i) => ['mcp-' + i, fs.realpathSync(root)]));
  assert.equal((await invoke('get_vision_items')).items[0].id, 'item-0');
  assert.equal((await invoke('set_workspace', { workspaceId: 'mcp-1' })).root, fs.realpathSync(roots[1]));
  assert.equal((await invoke('get_vision_items')).items[0].id, 'item-1');
  assert.equal((await invoke('get_vision_items')).items[0].id, 'item-1');
  assert.deepEqual(errors, []);
});

test('A02-N8 a read in a folder that is no project creates nothing there', { timeout: 30000 }, async t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-mcp-plain-'));
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve(import.meta.dirname, '../server/compose-mcp.js')], cwd: parent, env: { ...process.env, COMPOSE_TARGET: parent }, stderr: 'pipe' });
  const client = new Client({ name: 'plain-folder-probe', version: '1' });
  t.after(async () => { await client.close(); fs.rmSync(parent, { recursive: true, force: true }); });
  await connectForTest(t, client, transport);
  const result = await client.callTool({ name: 'get_vision_items', arguments: {} });
  assert.deepEqual(fs.readdirSync(parent), []);
  assert.ok(!result.isError, JSON.stringify(result));
});

test('awaiting MCP work retains its root and bound-feature policy while another call rebinds', async () => {
  const { withProjectContext } = await import('../server/project-root.js');
  const { _testOnly_setSessionContext, _getBoundFeatureCode, _getSessionProfile } = await import('../server/compose-mcp-tools.js');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const a = { targetRoot: '/workspace-policy/a', workspaceId: 'policy-a' };
  const b = { targetRoot: '/workspace-policy/b', workspaceId: 'policy-b' };
  const pending = withProjectContext(a, async () => {
    _testOnly_setSessionContext({ profile: 'reviewer', boundFeatureCode: 'A-1' });
    await gate;
    assert.equal(_getBoundFeatureCode(), 'A-1');
    assert.equal(_getSessionProfile(), 'reviewer');
  });
  withProjectContext(b, () => {
    _testOnly_setSessionContext({ profile: 'implementer', boundFeatureCode: 'B-1' });
    assert.equal(_getBoundFeatureCode(), 'B-1');
    assert.equal(_getSessionProfile(), 'implementer');
  });
  release();
  await pending;
});
