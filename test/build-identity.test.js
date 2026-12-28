import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { selectBuildIdentity, withBuildIdentity } from '../lib/build-identity.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';
import { makeBuildWorkspace } from './helpers/build-stratum-fixture.js';
import { commitProject } from './helpers/commit-project.js';
import { newBuildAccumulatorRecord, runBuild, writeBuildAccumulator } from '../lib/build.js';

test('a replacement that loses its engine on reconnect records its own identity and the prior run', async t => {
  const featureCode = 'REOPEN-1';
  const cwd = commitProject(makeBuildWorkspace(featureCode), t);
  const saved = process.env.NODE_OPTIONS;
  t.after(() => {
    if (saved === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = saved;
    rmSync(cwd, { recursive: true, force: true });
  });
  const data = join(cwd, '.compose/data');
  const prior = { ...newBuildAccumulatorRecord(featureCode), last_terminal: 'failed', usd: 11 };
  writeBuildAccumulator(cwd, prior);
  const earlier = { featureCode, flowId: 'earlier-flow', mode: 'bug', status: 'complete' };
  writeFileSync(join(data, 'active-build.json'), JSON.stringify(earlier));
  // Start the real engine once, then end the replacement process before its handshake.
  const probe = join(cwd, 'end-on-reconnect.mjs');
  const log = join(cwd, 'started.txt');
  writeFileSync(probe, `import { appendFileSync } from 'node:fs';
    if (process.argv[1] === ${JSON.stringify(TS_MCP_BIN)} && process.env.COMPOSE_BUILD_ID) {
      appendFileSync(${JSON.stringify(log)}, process.env.COMPOSE_BUILD_ID + '\\n');
      if (process.env.COMPOSE_BUILD_ID !== ${JSON.stringify(prior.build_id)}) process.exit(1);
    }`);
  process.env.NODE_OPTIONS = [saved, '--import=' + pathToFileURL(probe).href].filter(Boolean).join(' ');
  await assert.rejects(runBuild(featureCode, { cwd, mode: 'bug', template: 'bug-fix',
    skipTriage: true, gateOpts: { nonInteractive: true } }), /closed|connect|transport/i);
  const ids = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(ids.length, 2);
  assert.equal(ids[0], prior.build_id);
  assert.notEqual(ids[1], prior.build_id);
  const row = JSON.parse(readFileSync(join(data, 'build-history.jsonl'), 'utf8').trim());
  assert.equal(row.flowId, null);
  assert.equal(row.previousFlowId, earlier.flowId);
  assert.equal(row.accumulator_build_id, ids[1]);
  assert.equal(row.cost_usd, 0);
  assert.equal(row.status, 'failed');
  assert.deepEqual(JSON.parse(readFileSync(join(data, 'active-build.json'), 'utf8')), earlier);
});

test('the Stratum process receives this attempt’s id on connect and after rotation', async t => {
  const root = mkdtempSync(join(tmpdir(), 'test_build_identity_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'ids.txt');
  const probe = join(root, 'identity.mjs');
  writeFileSync(probe, `import { appendFileSync } from 'node:fs';
    appendFileSync(${JSON.stringify(output)}, process.env.COMPOSE_BUILD_ID + '\\n');`);
  const client = new StratumMcpClient();
  const env = { ...process.env, COMPOSE_BUILD_ID: 'outside', STRATUM_STATE_ROOT: root };
  async function inspect() {
    try {
      await client.connect({ cwd: root, command: process.execPath, env,
        args: ['--import', pathToFileURL(probe).href, TS_MCP_BIN] });
      assert.equal(await client.hasTool('stratum_plan'), true);
    } finally {
      await client.close();
    }
  }
  await withBuildIdentity(async () => {
    selectBuildIdentity('earlier');
    await inspect();
    selectBuildIdentity('replacement');
    await inspect();
  });
  await inspect();
  assert.equal(env.COMPOSE_BUILD_ID, 'outside');
  assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n'), ['earlier', 'replacement', 'outside']);
});
