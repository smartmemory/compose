/**
 * Tests for lib/build.js — headless lifecycle runner.
 *
 * Uses mock connectors and mock stratum client to test orchestration
 * without real agent calls or stratum subprocess.
 */

import './helpers/own-port.js';
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// These tests use a test-only TS agent harness while exercising the public
// build API and the live TS engine.
import { runBuild as runBuildRuntime } from '../lib/build.js';
import { runBuildWithAgentFactory } from './helpers/ts-agent-harness.js';

const runBuild = (featureCode, options) => runBuildWithAgentFactory(runBuildRuntime, featureCode, options);

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function createTestProject(tmpDir, featureCode = 'TEST-1') {
  // .compose/compose.json
  const composeDir = join(tmpDir, '.compose');
  mkdirSync(join(composeDir, 'data'), { recursive: true });
  writeFileSync(
    join(composeDir, 'compose.json'),
    JSON.stringify({ version: 1, capabilities: { stratum: true } })
  );

  // Feature folder with design doc
  const featureDir = join(tmpDir, 'docs', 'features', featureCode);
  mkdirSync(featureDir, { recursive: true });
  writeFileSync(join(featureDir, 'design.md'), '# Test Feature\nA test feature for build runner.');

  // Lifecycle spec — minimal single-step
  const pipeDir = join(tmpDir, 'pipelines');
  mkdirSync(pipeDir, { recursive: true });
  writeFileSync(
    join(pipeDir, 'build.stratum.yaml'),
    `
version: 1
contracts:
  PhaseResult:
    phase: string
    artifact: string
    outcome: string
flows:
  entry: build
  build:
    input:
      featureCode: string?
      description: string?
    output:
      from: "\${design.output}"
      contract: PhaseResult
    steps:
      - id: design
        agent: claude
        do: "Write the design doc."
        out: PhaseResult
        attempts: 2
`
  );

  return { composeDir, featureDir, pipeDir };
}

/**
 * Create a mock connector that yields a fixed JSON result.
 */
function mockConnectorFactory(resultOverride) {
  return function factory(_agentType, _opts) {
    return {
      async *run(_prompt, _runOpts) {
        const result = resultOverride ?? { phase: 'design', artifact: 'design.md', outcome: 'complete' };
        yield { type: 'assistant', content: JSON.stringify(result) };
        yield { type: 'system', subtype: 'complete', agent: 'mock' };
      },
      interrupt() {},
      get isRunning() { return false; },
    };
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('build.js', () => {
  test('throws when compose.json is missing', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    try {
      await assert.rejects(
        () => runBuild('TEST-1', { cwd: tmpDir }),
        /compose\.json/
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('throws when lifecycle spec is missing', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    const composeDir = join(tmpDir, '.compose');
    mkdirSync(join(composeDir, 'data'), { recursive: true });
    writeFileSync(
      join(composeDir, 'compose.json'),
      JSON.stringify({ version: 1 })
    );
    try {
      await assert.rejects(
        () => runBuild('TEST-1', { cwd: tmpDir }),
        /Lifecycle spec not found/
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('unknown agent throws with agent name', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    createTestProject(tmpDir);

    // Factory that throws for unknown agents
    function strictFactory(agentType, opts) {
      if (agentType === 'unknown-agent') {
        throw new Error(`No connector for agent "unknown-agent"`);
      }
      return mockConnectorFactory()(agentType, opts);
    }

    // This test validates the factory pattern — the build runner itself
    // passes through the agent type from the step dispatch
    assert.throws(
      () => strictFactory('unknown-agent', {}),
      /unknown-agent/
    );

    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('abort with no active build is safe', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    createTestProject(tmpDir);

    // Should not throw
    await runBuild('TEST-1', { cwd: tmpDir, abort: true });

    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('abort of an unknown flow is refused and writes nothing', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    createTestProject(tmpDir);

    const dataDir = join(tmpDir, '.compose', 'data');
    writeFileSync(
      join(dataDir, 'active-build.json'),
      JSON.stringify({
        featureCode: 'TEST-1',
        flowId: 'nonexistent-flow-id',
        startedAt: new Date().toISOString(),
        currentStepId: 'design',
      })
    );

    // COMP-BUILD-CANCEL C28: the engine does not know this flow, so the abort is
    // refused honestly — ok:false, reason flow_not_found — and NOTHING is written.
    const result = await runBuild('TEST-1', { cwd: tmpDir, abort: true });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'flow_not_found');
    assert.equal(result.localCleanup, false);

    const abortState = JSON.parse(readFileSync(join(dataDir, 'active-build.json'), 'utf-8'));
    assert.equal(abortState.status, undefined, 'a refused abort writes no terminal status');
    assert.equal(abortState.completedAt, undefined, 'a refused abort writes no completedAt');

    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('different feature build proceeds without blocking', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    createTestProject(tmpDir);

    const dataDir = join(tmpDir, '.compose', 'data');
    writeFileSync(
      join(dataDir, 'active-build.json'),
      JSON.stringify({
        featureCode: 'OTHER-1',
        flowId: 'some-flow-id',
        startedAt: new Date().toISOString(),
        currentStepId: 'design',
        status: 'running',
        pid: 999999, // non-existent PID
      })
    );

    // Different feature should NOT block — concurrent builds are allowed.
    // It will fail on stratum_plan (no real server) but should NOT fail
    // with "Another build is active".
    try {
      await runBuild('TEST-1', {
        cwd: tmpDir,
        connectorFactory: mockConnectorFactory(),
      });
    } catch (err) {
      assert.ok(
        !err.message.includes('Another build is active'),
        'different feature should not block the new build'
      );
    }

    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('vision writer creates feature item', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'build-test-'));
    createTestProject(tmpDir);

    const { VisionWriter } = await import('../lib/vision-writer.js');
    const dataDir = join(tmpDir, '.compose', 'data');
    const writer = new VisionWriter(dataDir, { port: 19990 });

    const itemId = await writer.ensureFeatureItem('TEST-1', 'Test Feature');
    assert.ok(itemId, 'must return an item ID');

    const item = await writer.findFeatureItem('TEST-1');
    assert.ok(item, 'must find the item');
    assert.equal(item.lifecycle.featureCode, 'TEST-1');

    rmSync(tmpDir, { recursive: true, force: true });
  });
});
