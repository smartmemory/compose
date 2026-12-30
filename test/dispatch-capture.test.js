// tree-wide: runs the command in a copy of lib, server and contracts
import { tier, codexDefault } from './helpers/model-catalog.js';
/**
 * Phase 2 dispatch ownership and context capture.
 */

process.env.NODE_ENV = 'test';

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { StratumMcpClient } = await import('../lib/stratum-mcp-client.js');
const { runLocalClaudeAgent } = await import('../lib/local-claude-connector.js');
const { runAndNormalize, AgentError } = await import('../lib/result-normalizer.js');
const { judge } = await import('../lib/experiment-judge.js');
const { readEvents, DISPATCH_LEDGER_RELATIVE_PATH } = await import('../lib/dispatch-ledger.js');

function tempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function cleanup(...dirs) {
  for (const dir of dirs) {
    try { chmodSync(join(dir, '.compose'), 0o700); } catch {}
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

function makeClient(responses) {
  const calls = [];
  const client = new StratumMcpClient();
  Object.defineProperty(client, '_testClient', {
    configurable: true,
    value: {
      async callTool({ name, arguments: args }) {
        calls.push({ name, args });
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return {
          content: [{ type: 'text', text: JSON.stringify(next ?? {}) }],
        };
      },
    },
  });
  return { client, calls };
}

function successQuery({
  text = '{}',
  model = 'claude-returned',
  inputTokens = 3,
  outputTokens = 2,
  costUsd = 0.02,
  durationMs = 7,
} = {}) {
  return async function* query() {
    if (model !== null) yield { type: 'system', subtype: 'init', model };
    yield {
      type: 'result',
      subtype: 'success',
      result: text,
      total_cost_usd: costUsd,
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      duration_ms: durationMs,
    };
  };
}

function assertHiddenCarrier(value, expected = undefined) {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'dispatchId');
  assert.ok(descriptor, 'dispatchId carrier must exist');
  assert.equal(descriptor.enumerable, false);
  assert.match(descriptor.value, /^[0-9a-f-]{36}$/i);
  if (expected !== undefined) assert.equal(descriptor.value, expected);
  assert.equal(Object.keys(value).includes('dispatchId'), false);
}

describe('connector-owned dispatch capture', () => {
  test('agentRun records exactly one event and keeps intended/executed effort distinct', async () => {
    const project = tempDir('dispatch-project-');
    const worktree = tempDir('dispatch-worktree-');
    try {
      const { client, calls } = makeClient([{
        text: 'ok',
        usage: { tokens: 12, usd: 0.5, ms: 9 },
        telemetry: { model: 'claude-executed', effort: 'high', durationMs: 8 },
      }]);
      const result = await client.agentRun('claude', 'prompt', {
        cwd: worktree,
        effort: 'medium',
        telemetry: {
          project_cwd: project,
          site: 'build-step',
          build_id: 'build-1',
          feature_code: 'COMP-X',
          step_id: 'execute',
          attempt: 2,
          effort_intended: 'low',
        },
      });

      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].args, { agent: 'claude', prompt: 'prompt', cwd: worktree, effort: 'medium' });
      assertHiddenCarrier(result);
      const rows = readEvents(project);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].dispatch_id, result.dispatchId);
      assert.equal(rows[0].site, 'build-step');
      assert.equal(rows[0].effort_intended, 'low');
      assert.equal(rows[0].effort_executed, 'high');
      assert.equal(rows[0].tokens_in, null);
      assert.equal(rows[0].tokens_out, null);
      assert.equal(rows[0].tokens_total, 12);
      assert.equal(rows[0].usd, 0.5);
      assert.equal(rows[0].duration_ms, 9);
      assert.equal(existsSync(join(worktree, DISPATCH_LEDGER_RELATIVE_PATH)), false);
    } finally {
      cleanup(project, worktree);
    }
  });

  // COMP-COST-OWNER: the connector reports the input/output split and the cost's
  // provenance BESIDE the Budget-shaped usage (STRAT-USAGE-SPLIT, the same seam
  // lib/stratum-mcp-client.js:873 already prefers for the routing record). The
  // ledger row dropped all three, so every stratum-routed row carried a bare
  // total. Measured 2026-09-14: tokens_in null on 36/39 claude rows and 6/6 codex
  // rows, which is why 449,116 historical unpriced tokens can never be repriced.
  test('a dispatch row carries the connector split and the cost provenance', async () => {
    const project = tempDir('dispatch-split-');
    const worktree = tempDir('dispatch-split-wt-');
    try {
      const { client } = makeClient([{
        text: 'ok',
        usage: { tokens: 428663, usd: 0.4194, ms: 120 },
        split: { input: 403379, output: 25284, cacheRead: 380000 },
        usdSource: 'estimated',
        telemetry: { model: codexDefault, effort: 'high', durationMs: 118 },
      }]);
      await client.agentRun('codex', 'prompt', {
        cwd: worktree,
        telemetry: { project_cwd: project, site: 'build-step', step_id: 'test_review' },
      });

      const [row] = readEvents(project);
      assert.equal(row.tokens_in, 403379);
      assert.equal(row.tokens_out, 25284);
      // The reported total stays the connector's own number; it is not recomputed
      // from the split, which excludes nothing and would silently change meaning.
      assert.equal(row.tokens_total, 428663);
      // An ESTIMATED dollar must never reach a consumer looking like a reported one.
      assert.equal(row.usd, 0.4194);
      assert.equal(row.usd_source, 'estimated');
    } finally {
      cleanup(project, worktree);
    }
  });

  // COMP-PIPE-EDIT-CHAT-PANE-1 F6 (review L4): claude's split is three DISJOINT input counts,
  // so a 141K-token turn served from cache was recorded as tokens_in 2. Codex's input already
  // includes its cache reads (the row above), so only claude sums.
  test('a claude row carries the true input total and its cache share; codex is not double-counted', async () => {
    const project = tempDir('dispatch-claude-cache-');
    const worktree = tempDir('dispatch-claude-cache-wt-');
    try {
      const { client } = makeClient([
        { text: 'ok', usage: { tokens: 1877, usd: 0.0319, ms: 900 },
          split: { input: 2, output: 1875, cacheRead: 141114 }, usdSource: 'reported',
          telemetry: { model: 'claude-sonnet-5-5', durationMs: 900 } },
        { text: 'ok', usage: { tokens: 1729, usd: 0.47, ms: 900 },
          split: { input: 3, output: 1727, cacheCreation: 113739 }, usdSource: 'reported',
          telemetry: { model: 'claude-sonnet-5-5', durationMs: 900 } },
        { text: 'ok', usage: { tokens: 30, ms: 9 }, split: { input: 20, output: 10, cacheRead: 15 },
          telemetry: { model: codexDefault, durationMs: 9 } },
      ]);
      const telemetry = { project_cwd: project, site: 'pipe-chat' };
      await client.agentRun('claude', 'prompt', { cwd: worktree, telemetry });
      await client.agentRun('claude', 'prompt', { cwd: worktree, telemetry });
      await client.agentRun('codex', 'prompt', { cwd: worktree, telemetry: { ...telemetry, site: 'build-step' } });
      const [warm, cold, codex] = readEvents(project);
      assert.equal(warm.tokens_in, 2 + 141114);
      assert.equal(warm.tokens_cache_read, 141114);
      assert.equal('tokens_cache_creation' in warm, false, 'unreported stays absent, not 0');
      assert.equal(cold.tokens_in, 3 + 113739);
      assert.equal(cold.tokens_cache_creation, 113739);
      assert.equal(cold.tokens_total, 1729, 'tokens_total stays the connector total');
      assert.equal(codex.tokens_in, 20);
      assert.equal(codex.tokens_cache_read, 15);
    } finally {
      cleanup(project, worktree);
    }
  });

  test('a dispatch with no split or provenance still records nulls, not zeros', async () => {
    const project = tempDir('dispatch-nosplit-');
    const worktree = tempDir('dispatch-nosplit-wt-');
    try {
      const { client } = makeClient([{ text: 'ok', usage: { tokens: 12, ms: 9 } }]);
      await client.agentRun('codex', 'prompt', {
        cwd: worktree,
        telemetry: { project_cwd: project, site: 'build-step' },
      });
      const [row] = readEvents(project);
      // A missing split is UNKNOWN, never a measured zero — the S2 lesson.
      assert.equal(row.tokens_in, null);
      assert.equal(row.tokens_out, null);
      assert.equal(row.usd, null);
      assert.equal(row.usd_source, null);
    } finally {
      cleanup(project, worktree);
    }
  });

  test('runAgentText remains a primitive string and records one dispatch', async () => {
    const project = tempDir('dispatch-text-');
    try {
      const { client, calls } = makeClient([{ text: 'plain text' }]);
      const result = await client.runAgentText('codex', 'prompt', {
        cwd: project,
        telemetry: { project_cwd: project, site: 'gate-qa' },
      });
      assert.equal(result, 'plain text');
      assert.equal(typeof result, 'string');
      assert.equal(calls.length, 1);
      const rows = readEvents(project);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].site, 'gate-qa');
      assert.equal(rows[0].agent, 'codex');
    } finally {
      cleanup(project);
    }
  });

  test('blocked and thrown Stratum calls record valid null-usage rows and preserve errors', async () => {
    const project = tempDir('dispatch-error-');
    try {
      const original = new Error('mcp disconnected');
      const { client } = makeClient([
        { status: 'budget_exhausted', text: '' },
        original,
      ]);
      const blocked = await client.agentRun('claude', 'blocked', {
        telemetry: { project_cwd: project, site: 'build-step' },
      });
      assertHiddenCarrier(blocked);

      let thrown;
      try {
        await client.agentRun('claude', 'error', {
          telemetry: { project_cwd: project, site: 'build-step' },
        });
      } catch (error) {
        thrown = error;
      }
      assert.equal(thrown, original);
      assertHiddenCarrier(thrown);

      const rows = readEvents(project);
      assert.equal(rows.length, 2);
      assert.equal(rows[0].outcome, 'blocked');
      assert.equal(rows[1].outcome, 'error');
      for (const row of rows) {
        assert.equal(row.tokens_in, null);
        assert.equal(row.tokens_out, null);
        assert.equal(row.tokens_total, null);
        assert.equal(row.usd, null);
      }
    } finally {
      cleanup(project);
    }
  });

  test('local Claude records reported provenance only when success or failure has a cost', async () => {
    const project = tempDir('dispatch-local-');
    const worktree = tempDir('dispatch-local-worktree-');
    try {
      const success = await runLocalClaudeAgent('prompt', {
        cwd: worktree,
        model: 'requested-model',
        telemetry: {
          project_cwd: project,
          site: 'consumer',
          effort_intended: 'medium',
        },
        query: successQuery({ model: 'returned-model' }),
      });
      assertHiddenCarrier(success);
      assert.equal(success.usage.usd_source, 'reported');

      const unknownCost = await runLocalClaudeAgent('prompt', {
        telemetry: { project_cwd: project, site: 'consumer' },
        query: successQuery({ model: 'unknown-cost-model', costUsd: null }),
      });
      assert.deepEqual(
        { cost_usd: unknownCost.usage.cost_usd, usd: unknownCost.usage.usd },
        { cost_usd: null, usd: null },
      );
      assert.equal(unknownCost.usage.usd_source ?? null, null);

      const sdkFailureQuery = async function* sdkFailureQuery() {
        yield { type: 'system', subtype: 'init', model: 'failed-model' };
        yield {
          type: 'result', subtype: 'error_during_execution', errors: ['billable failure'],
          total_cost_usd: 0.03, usage: { input_tokens: 4, output_tokens: 1 }, duration_ms: 8,
        };
      };
      await assert.rejects(
        runLocalClaudeAgent('prompt', {
          telemetry: { project_cwd: project, site: 'consumer' },
          query: sdkFailureQuery,
        }),
        (error) => {
          assert.equal(error.usage.usd_source, 'reported');
          return true;
        },
      );

      const original = new Error('sdk transport failed');
      const failingQuery = async function* failingQuery() { throw original; };
      let thrown;
      try {
        await runLocalClaudeAgent('prompt', {
          telemetry: { project_cwd: project, site: 'consumer' },
          query: failingQuery,
        });
      } catch (error) {
        thrown = error;
      }
      assert.equal(thrown, original);
      assertHiddenCarrier(thrown);

      const rows = readEvents(project);
      assert.equal(rows.length, 4);
      assert.deepEqual(
        rows.map((row) => [row.outcome, row.model, row.tokens_in, row.tokens_out, row.tokens_total]),
        [
          ['ok', 'returned-model', 3, 2, 5],
          ['ok', 'unknown-cost-model', 3, 2, 5],
          ['error', 'failed-model', 4, 1, 5],
          ['error', null, null, null, null],
        ],
      );
      assert.deepEqual(rows.map((row) => row.usd), [0.02, null, 0.03, null]);
      assert.deepEqual(rows.map((row) => row.usd_source ?? null), ['reported', null, 'reported', null]);
      assert.equal(rows[0].effort_intended, 'medium');
      assert.equal(rows[0].effort_executed, null);
      assert.equal(rows[1].effort_executed, null);
      assert.equal(rows[2].effort_executed, null);
      assert.equal(rows[3].effort_executed, null);
    } finally {
      cleanup(project, worktree);
    }
  });

  test('local Claude normalizer keeps an SDK failure with unknown cost unlabelled', async () => {
    const project = tempDir('dispatch-local-normalizer-failure-');
    try {
      const { client } = makeClient([]);
      const unknownCostFailureQuery = async function* unknownCostFailureQuery() {
        yield { type: 'system', subtype: 'init', model: 'failed-model' };
        yield {
          type: 'result', subtype: 'error_during_execution', errors: ['unpriced failure'],
          usage: { input_tokens: 4, output_tokens: 1 }, duration_ms: 8,
        };
      };

      await assert.rejects(
        runAndNormalize(null, 'prompt', {
          step_id: 'work', agent: 'claude', output_fields: {},
        }, {
          stratum: client,
          localExecution: true,
          localQuery: unknownCostFailureQuery,
          telemetry: { project_cwd: project, site: 'consumer' },
        }),
        (error) => {
          assert.ok(error instanceof AgentError);
          assert.deepEqual(
            {
              cost_usd: error.usage.cost_usd,
              usd: error.usage.usd,
              has_usd_source: Object.hasOwn(error.usage, 'usd_source'),
            },
            { cost_usd: null, usd: null, has_usd_source: false },
          );
          return true;
        },
      );
    } finally {
      cleanup(project);
    }
  });

  test('local Claude normalizer preserves a provider-reported zero cost', async () => {
    const project = tempDir('dispatch-local-normalizer-zero-');
    try {
      const { client } = makeClient([]);
      const normalized = await runAndNormalize(null, 'prompt', {
        step_id: 'work', agent: 'claude', output_fields: {},
      }, {
        stratum: client,
        localExecution: true,
        localQuery: successQuery({ costUsd: 0 }),
        telemetry: { project_cwd: project, site: 'consumer' },
      });

      assert.equal(normalized.usages.length, 1);
      assert.deepEqual(
        {
          cost_usd: normalized.usages[0].cost_usd,
          usd_source: normalized.usages[0].usd_source,
        },
        { cost_usd: 0, usd_source: 'reported' },
      );
    } finally {
      cleanup(project);
    }
  });

  test('local Claude forwards opts.effort to the SDK and records it as effort_executed', async () => {
    const project = tempDir('dispatch-effort-');
    const worktree = tempDir('dispatch-effort-worktree-');
    let seenEffort = 'UNSET';
    const capturingQuery = ({ options }) => {
      seenEffort = options?.effort ?? null;
      return (async function* () {
        yield { type: 'system', subtype: 'init', model: 'returned-model' };
        yield {
          type: 'result', subtype: 'success', result: '{}',
          total_cost_usd: 0.01, usage: { input_tokens: 1, output_tokens: 1 }, duration_ms: 5,
        };
      })();
    };
    try {
      await runLocalClaudeAgent('prompt', {
        cwd: worktree,
        effort: 'high',
        telemetry: { project_cwd: project, site: 'consumer', effort_intended: 'high' },
        query: capturingQuery,
      });
      // The effort tier reached the SDK query (executed, not merely intended)...
      assert.equal(seenEffort, 'high');
      const rows = readEvents(project);
      assert.equal(rows.length, 1);
      // ...and is recorded as effort_executed, distinct from effort_intended.
      assert.equal(rows[0].effort_intended, 'high');
      assert.equal(rows[0].effort_executed, 'high');
    } finally {
      cleanup(project, worktree);
    }
  });

  test('a pre-execution failure records effort_executed null even when opts.effort is set', async () => {
    const project = tempDir('dispatch-effort-fail-');
    // The SDK throws before emitting any message: no model ran, so the requested
    // effort tier must not land in the executed-effort curve.
    const throwingQuery = async function* throwingQuery() { throw new Error('sdk startup failed'); };
    try {
      await assert.rejects(runLocalClaudeAgent('prompt', {
        effort: 'high',
        telemetry: { project_cwd: project, site: 'consumer', effort_intended: 'high' },
        query: throwingQuery,
      }));
      const rows = readEvents(project);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].outcome, 'error');
      assert.equal(rows[0].effort_intended, 'high');
      assert.equal(rows[0].effort_executed, null);
    } finally {
      cleanup(project);
    }
  });

  test('A07-X4: a run whose caller names no project writes its cost into the folder it works for', async () => {
    const project = tempDir('dispatch-new-project-');
    try {
      // The calls of `compose new` and of the design chat: a cwd and no telemetry project.
      const { client } = makeClient([
        { text: '{"summary":"s"}', usage: { tokens: 5, usd: 0.1 } }, { text: 'plain' }, new Error('agent failed'),
      ]);
      const step = { step_id: 'research', agent: 'codex', output_contract: 'Result', output_fields: { summary: 'string' } };
      await runAndNormalize(null, 'prompt', step, { stratum: client, cwd: project });
      await client.runAgentText('claude', 'question', { cwd: project });
      await assert.rejects(client.agentRun('claude', 'prompt', { cwd: project }));
      await runLocalClaudeAgent('prompt', { cwd: project, query: successQuery() });
      const rows = readEvents(project);
      assert.deepEqual(rows.map(row => row.outcome), ['ok', 'ok', 'error', 'ok']);
      assert.equal(rows[0].usd, 0.1);
    } finally {
      cleanup(project);
    }
  });

  test('A07-X4: an installed Compose is never written into, and a cost with no project is reported', async () => {
    const dir = tempDir('dispatch-installed-');
    try {
      // An installed copy: the package without a .git, and the server's process folder is the package itself.
      const home = join(dir, 'node_modules', '@smartmemory', 'compose');
      mkdirSync(home, { recursive: true });
      for (const part of ['lib', 'server', 'contracts']) cpSync(join(import.meta.dirname, '..', part), join(home, part), { recursive: true });
      writeFileSync(join(home, 'package.json'), '{"type":"module"}');
      symlinkSync(realpathSync(join(import.meta.dirname, '..', 'node_modules')), join(home, 'node_modules'));
      const project = join(dir, 'project');
      const before = readdirSync(home).sort();
      const script = `
        const { runLocalClaudeAgent } = await import('./lib/local-claude-connector.js');
        const query = async function* () { yield { type: 'result', subtype: 'success', result: 'ok', total_cost_usd: 1, usage: {} }; };
        await runLocalClaudeAgent('p', { query });
        await runLocalClaudeAgent('p', { query, cwd: process.cwd() });
        await runLocalClaudeAgent('p', { query, cwd: ${JSON.stringify(project)} });`;
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: home, env, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(readdirSync(home).sort(), before, 'nothing was added to the package folder');
      assert.equal(readEvents(project).length, 1);
      assert.match(run.stderr, /not recorded: no project is known/);
      assert.match(run.stderr, /not recorded: it ran in the folder of the installed Compose/);
    } finally {
      cleanup(dir);
    }
  });

  test('missing site is recorded as unattributed', async () => {
    const project = tempDir('dispatch-unattributed-');
    try {
      const { client } = makeClient([{ text: 'ok' }]);
      await client.agentRun('claude', 'prompt', {
        telemetry: { project_cwd: project },
      });
      assert.equal(readEvents(project)[0].site, 'unattributed');
    } finally {
      cleanup(project);
    }
  });
});

describe('normalizer and explicit call-site context', () => {
  test('review repair records one primary and one repair dispatch with both carriers returned', async () => {
    const project = tempDir('dispatch-repair-');
    try {
      const repaired = JSON.stringify({ summary: 'fixed', findings: [] });
      const { client } = makeClient([
        { text: 'not json', telemetry: { model: 'm1', effort: 'low' } },
        { text: repaired, telemetry: { model: 'm1', effort: 'low' } },
      ]);
      const normalized = await runAndNormalize(null, 'review', {
        flow_id: 'flow-1',
        step_id: 'review',
        attempt: 3,
        agent: 'claude',
        output_fields: {},
      }, {
        stratum: client,
        reviewMode: true,
        profile: 'claude::fast',
        telemetry: {
          project_cwd: project,
          site: 'review',
          build_id: 'build-1',
          feature_code: 'COMP-X',
        },
      });

      assert.match(normalized.dispatchIds.primary, /^[0-9a-f-]{36}$/i);
      assert.match(normalized.dispatchIds.repair, /^[0-9a-f-]{36}$/i);
      const rows = readEvents(project);
      assert.equal(rows.length, 2);
      assert.deepEqual(rows.map((row) => row.site), ['review', 'review-repair']);
      assert.deepEqual(rows.map((row) => row.step_id), ['review', 'review']);
      assert.deepEqual(rows.map((row) => row.attempt), [3, 3]);
      assert.deepEqual(rows.map((row) => row.dispatch_id), [
        normalized.dispatchIds.primary,
        normalized.dispatchIds.repair,
      ]);
    } finally {
      cleanup(project);
    }
  });

  test('an unparseable repair is billed but not credited as the settling dispatch', async () => {
    const project = tempDir('dispatch-repair-unused-');
    try {
      const { client } = makeClient([
        { text: 'not json', usage: { tokens: 10, usd: 0.1 } },
        { text: 'still not json', usage: { tokens: 7, usd: 0.05 } },
      ]);
      const normalized = await runAndNormalize(null, 'review', {
        flow_id: 'flow-1',
        step_id: 'review',
        agent: 'claude',
        output_fields: {},
      }, {
        stratum: client,
        reviewMode: true,
        profile: 'claude::fast',
        telemetry: {
          project_cwd: project,
          site: 'review',
          build_id: 'build-1',
          feature_code: 'COMP-X',
        },
      });

      assert.match(normalized.dispatchIds.primary, /^[0-9a-f-]{36}$/i);
      assert.equal(normalized.dispatchIds.repair, null);
      const rows = readEvents(project);
      assert.equal(rows.filter((row) => row.kind === 'dispatch').length, 2);
      assert.equal(normalized.usage.output_tokens, 17);
      assert.ok(Math.abs(normalized.usage.cost_usd - 0.15) < 1e-9);
    } finally {
      cleanup(project);
    }
  });

  test('a repair dispatch that throws is not credited as the settling dispatch', async () => {
    const project = tempDir('dispatch-repair-failed-');
    try {
      const { client } = makeClient([
        { text: 'not json', usage: { tokens: 4, usd: 0.02 } },
        new Error('repair transport failed'),
        { status: 'already_error' }, // server confirms teardown before text fallback
      ]);
      const normalized = await runAndNormalize(null, 'review', {
        flow_id: 'flow-1',
        step_id: 'review',
        agent: 'claude',
        output_fields: {},
      }, {
        stratum: client,
        reviewMode: true,
        profile: 'claude::fast',
        telemetry: {
          project_cwd: project,
          site: 'review',
          build_id: 'build-1',
          feature_code: 'COMP-X',
        },
      });

      assert.match(normalized.dispatchIds.primary, /^[0-9a-f-]{36}$/i);
      assert.equal(normalized.dispatchIds.repair, null);
      assert.ok(normalized.result, 'text-mode fallback still yields a review result');
      const rows = readEvents(project);
      assert.deepEqual(
        rows.filter((row) => row.kind === 'dispatch').map((row) => row.outcome),
        ['ok', 'error'],
      );
    } finally {
      cleanup(project);
    }
  });

  test('normalizer copies a connector carrier through AgentError replacement', async () => {
    const underlying = new Error('connector failed');
    Object.defineProperty(underlying, 'dispatchId', { value: 'dispatch-original', enumerable: false });
    const stratum = {
      onEvent() { return () => {}; },
      async agentRun() { throw underlying; },
      async cancelAgentRun() {},
    };
    await assert.rejects(
      runAndNormalize(null, 'prompt', { step_id: 's', output_fields: {} }, { stratum }),
      (error) => {
        assert.ok(error instanceof AgentError);
        assert.equal(error.dispatchId, 'dispatch-original');
        assert.equal(Object.keys(error).includes('dispatchId'), false);
        return true;
      },
    );
  });

  test('judge records exactly one dispatch at site judge', async () => {
    const project = tempDir('dispatch-judge-');
    try {
      const payload = JSON.stringify({
        correctness: 8,
        clarity: 8,
        idiomaticity: 8,
        rationale: 'good',
      });
      const { client } = makeClient([{ text: `\`\`\`json\n${payload}\n\`\`\`` }]);
      const result = await judge({
        diff: 'diff',
        goal: 'goal',
        judgeModel: 'claude::fast',
        stratum: client,
        cwd: project,
      });
      assert.equal(result.correctness, 8);
      const rows = readEvents(project);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].site, 'judge');
    } finally {
      cleanup(project);
    }
  });
});

describe('capture is fail-open', () => {
  test('an EACCES ledger path preserves connector success values and original errors', async () => {
    const project = tempDir('dispatch-eacces-');
    const composeDir = join(project, '.compose');
    mkdirSync(composeDir);
    chmodSync(composeDir, 0o400);
    try {
      const { client } = makeClient([{ text: 'ok' }]);
      const stratumResult = await client.agentRun('claude', 'prompt', {
        telemetry: { project_cwd: project, site: 'build-step' },
      });
      assert.equal(stratumResult.text, 'ok');

      const original = new Error('original sdk error');
      const failingQuery = async function* failingQuery() { throw original; };
      await assert.rejects(
        runLocalClaudeAgent('prompt', {
          telemetry: { project_cwd: project, site: 'consumer' },
          query: failingQuery,
        }),
        (error) => error === original,
      );
    } finally {
      cleanup(project);
    }
  });
});
