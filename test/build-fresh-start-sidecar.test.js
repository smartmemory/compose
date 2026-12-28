/**
 * build-fresh-start-sidecar.test.js — I2 (real-path).
 *
 * The dirty-lenses sidecar (.compose/prior_dirty_lenses.json) is cleared on clean
 * completion but was NOT cleared at fresh-build start, so a killed dirty build's
 * sidecar would make an unrelated fresh build's review_triage take the RETRY PATH
 * on round one. This drives a REAL fresh runBuild over the TS bin with a stale
 * sidecar pre-seeded and asserts, via the actual dispatched step, that the sidecar
 * is gone before any step runs — i.e. triage would take the FIRST RUN PATH.
 */
import './helpers/own-port.js';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { persistPriorDirtyLenses, priorDirtyLensesPath, runBuild } from '../lib/build.js';
import { installAgentHarness } from './helpers/ts-agent-harness.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';

import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';
import { commitProject, removeCopies } from './helpers/commit-project.js';

const SPEC = `
version: 1
contracts:
  Result:
    value: string
flows:
  entry: build
  build:
    input:
      featureCode: string
      description: string
      implementer_agent: string
      reviewer_agent: string
    output:
      from: \${work.output}
      contract: Result
    steps:
      - id: work
        do: "build \${input.description}"
        out: Result
`;

describe('fresh build clears the dirty-lenses sidecar (I2)', () => {
  test('a stale prior_dirty_lenses.json is gone before the first step runs', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'fresh-sidecar-'));
    const stateRoot = await mkdtemp(join(tmpdir(), 'fresh-sidecar-state-'));
    const client = new StratumMcpClient();
    let sidecarSeenAtDispatch = null;
    try {
      await mkdir(join(workspace, '.compose', 'data'), { recursive: true });
      await mkdir(join(workspace, 'pipelines'), { recursive: true });
      await mkdir(join(workspace, 'docs', 'features', 'FRESH-1'), { recursive: true });
      await writeFile(join(workspace, '.compose', 'compose.json'), JSON.stringify({ version: 2, capabilities: { stratum: true } }));
      await writeFile(join(workspace, 'pipelines', 'build.stratum.yaml'), SPEC);
      await writeFile(join(workspace, 'docs', 'features', 'FRESH-1', 'description.md'), '# fresh\n');
      await mkdir(join(workspace, 'docs', 'features', 'GONE-1'), { recursive: true });
      await writeFile(join(workspace, 'docs', 'features', 'GONE-1', 'description.md'), '# gone\n');
      commitProject(workspace);
      // Simulate a prior KILLED dirty build that left its sidecar behind.
      persistPriorDirtyLenses(join(workspace, '.compose'), 'FRESH-1', ['security']);
      persistPriorDirtyLenses(join(workspace, '.compose'), 'OTHER-1', ['security']); // of another item: it stays

      // The program of GONE-1 was closed while its question waited. It keeps its record and can go on, so its question stays open
      // beside this build (C9-G11-6). It is closed when GONE-1 itself starts from the beginning (C5-A15-5).
      const data = join(workspace, '.compose', 'data');
      const visionFile = join(data, 'vision-state.json');
      await writeFile(visionFile, JSON.stringify({ items: [], connections: [], gates: ['flow-gone', 'flow-other'].map((flowId) => ({
        id: flowId + ':ask:1', flowId, stepId: 'ask', itemId: 'gone-item', status: 'pending', createdAt: new Date().toISOString() })) }));
      await writeFile(join(data, 'active-build.json'), JSON.stringify({
        featureCode: 'GONE-1', flowId: 'flow-gone', status: 'running', pid: 99999999, startedAt: '2026-12-25T00:00:00.000Z' }));

      const connect = () => client.connect({
        command: process.env.COMPOSE_STRATUM_TS_NODE || process.execPath,
        args: [TS_MCP_BIN], env: { ...process.env, STRATUM_STATE_ROOT: stateRoot },
      });
      await connect();
      // The dispatched step records whether the sidecar still exists when it runs.
      installAgentHarness(client, function factory(_agent, { cwd }) {
        return {
          async *run() {
            sidecarSeenAtDispatch = existsSync(priorDirtyLensesPath(join(cwd, '.compose'), 'FRESH-1'));
            yield { type: 'assistant', content: JSON.stringify({ value: 'built' }) };
            yield { type: 'system', subtype: 'complete', agent: 'stub' };
          },
          interrupt() {}, get isRunning() { return false; },
        };
      }, workspace);

      await runBuild('FRESH-1', {
        cwd: workspace, stratum: client, template: 'build', skipTriage: true, description: 'x',
      });

      assert.equal(sidecarSeenAtDispatch, false,
        'the fresh build must clear the stale sidecar BEFORE the first step dispatches (FIRST RUN PATH)');
      assert.ok(!existsSync(priorDirtyLensesPath(join(workspace, '.compose'), 'FRESH-1')),
        'the stale sidecar must be gone on disk');
      assert.ok(existsSync(priorDirtyLensesPath(join(workspace, '.compose'), 'OTHER-1')));
      const active = JSON.parse(await readFile(join(workspace, '.compose', 'data', 'active-build.json'), 'utf8'));
      assert.equal(active.status, 'complete');
      const asked = JSON.parse(await readFile(visionFile, 'utf8')).gates;
      assert.deepEqual(asked.map((gate) => [gate.flowId, gate.status, gate.comment]), [
        ['flow-gone', 'pending', undefined], ['flow-other', 'pending', undefined]]);
      await connect(); // the build before closed it
      const flowCancel = client.flowCancel.bind(client); // the engine never had this run: its close is played
      client.flowCancel = (runId, ...rest) => (runId === 'flow-gone' ? Promise.resolve({ status: 'cancelled', flowSettled: true, acknowledged: true }) : flowCancel(runId, ...rest));
      await runBuild('GONE-1', { cwd: workspace, stratum: client, template: 'build', skipTriage: true, description: 'x', fresh: true });
      const then = JSON.parse(await readFile(visionFile, 'utf8')).gates;
      assert.deepEqual(then.map((gate) => [gate.flowId, gate.status, gate.comment]), [
        ['flow-gone', 'resolved', 'The build ended before an answer.'], ['flow-other', 'pending', undefined]]);
    } finally {
      await client.close();
      removeCopies(workspace);
      await rm(workspace, { recursive: true, force: true });
      await rm(stateRoot, { recursive: true, force: true });
    }
  });
});
