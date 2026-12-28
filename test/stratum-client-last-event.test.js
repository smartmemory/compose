/**
 * COMP-V2-GAPS-WAVE-2 (B-DS4): the last events of an agent run and its result can arrive in one read. No event may be lost
 * then: a design answer without its last part would also be saved without it.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';

// An engine that writes three events and the result with one write, the way a busy pipe delivers them.
const ENGINE = `
import { createInterface } from 'node:readline';
const line = (m) => JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n';
createInterface({ input: process.stdin }).on('line', (text) => {
  const { id, method, params } = JSON.parse(text);
  if (method === 'initialize') process.stdout.write(line({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } } }));
  else if (method === 'tools/list') process.stdout.write(line({ id, result: { tools: [{ name: 'stratum_agent_run', inputSchema: { type: 'object', properties: Object.fromEntries(['agent', 'prompt', 'cwd', 'type'].map((k) => [k, {}])) } }] } }));
  else if (method === 'tools/call') {
    const event = (n) => line({ method: 'notifications/progress', params: { progressToken: params._meta.progressToken, progress: n, message: JSON.stringify({
      schema_version: '0.2.6', step_id: '_agent_run', seq: n, ts: new Date().toISOString(), kind: 'agent_relay', metadata: { role: 'assistant', text: 'part ' + n } }) } });
    process.stdout.write(event(1) + event(2) + event(3) + line({ id, result: { content: [{ type: 'text', text: '{"text":"done"}' }], structuredContent: { text: 'done' } } }));
  }
});
`;

let dir;
let client;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'last-event-'));
  writeFileSync(join(dir, 'engine.mjs'), ENGINE);
  client = new StratumMcpClient();
  await client.connect({ command: process.execPath, args: [join(dir, 'engine.mjs')], cwd: dir });
});
after(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

test('events that arrive together with the result are all handed on before the call answers', async () => {
  const seen = [];
  const stop = client.onEvent('run-1', '_agent_run', (event) => seen.push(event.metadata.text));
  const result = await client.agentRun('claude', 'say it', { cwd: dir, correlationId: 'run-1' });
  stop();
  assert.equal(result.text, 'done');
  assert.deepEqual(seen, ['part 1', 'part 2', 'part 3']);
});
