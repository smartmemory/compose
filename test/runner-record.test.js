/**
 * B-RC: every attempt carries which model and runner did it, planned next to used.
 *
 * Run with: node --test test/runner-record.test.js
 * The two tests with the real lookup need a Stratum that has it (surface 28); without one they are skipped by name.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runLocalClaudeAgent } from '../lib/local-claude-connector.js';
import { runConsumerIssuance } from '../lib/build.js';
import { runAndNormalize } from '../lib/result-normalizer.js';
import { createRunnerFactsLoader, loadRunnerFacts, telemetryField } from '../lib/runner-facts.js';

process.env.NODE_ENV = 'test';

const RECORD = { planned: { lookedUpAt: 'a' }, used: { lookedUpAt: 'b' } };
const INIT = { type: 'system', subtype: 'init', model: 'claude-opus-5-6', tools: ['Read', 'Grep'], apiKeySource: 'none' };
const DONE = { type: 'result', subtype: 'success', is_error: false, result: '{"summary":"ok","outcome":"complete"}', duration_ms: 12,
  total_cost_usd: 0.01, usage: { input_tokens: 3, output_tokens: 4 } };
const FAILED = { ...DONE, subtype: 'error_during_execution', is_error: true, result: 'boom' };
const queryOf = (...messages) => () => (async function* () { yield* messages; })();
const fakeLookup = async () => ({
  plannedRunnerFacts: (request) => ({ request }),
  usedRunnerFacts: (planned, seen) => ({ seen: { ...seen } }),
});
const lookup = await loadRunnerFacts();
const noLookup = lookup ? false : 'this Stratum has no runner lookup';

describe('Claude started by Compose itself', () => {
  it('records what it was given next to what Claude says it used', async () => {
    const { telemetry } = await runLocalClaudeAgent('x', { model: 'claude-sonnet-5-6', effort: 'high',
      allowedTools: ['Read'], disallowedTools: ['Bash'], cwd: '/work', query: queryOf(INIT, DONE), loadRunnerFacts: fakeLookup });
    const { request } = telemetry.runner.planned;
    assert.deepEqual({ ...request, env: undefined }, { agent: 'claude', cwd: '/work', env: undefined, exactTools: true,
      model: 'claude-sonnet-5-6', effort: 'high', allowedTools: ['Read'], disallowedTools: ['Bash'] });
    assert.deepEqual(telemetry.runner.used.seen, { model: 'claude-opus-5-6', tools: ['Read', 'Grep'], keySource: 'none' });
  });

  it('keeps the record on a failed run, and invents nothing when Claude never named its model', async () => {
    await assert.rejects(runLocalClaudeAgent('x', { model: 'm', query: queryOf(INIT, FAILED), loadRunnerFacts: fakeLookup }), (error) => {
      assert.equal(error.telemetry.model, 'claude-opus-5-6');
      assert.equal(error.telemetry.durationMs, 12);
      assert.ok(error.telemetry.runner.planned);
      return true;
    });
    await assert.rejects(runLocalClaudeAgent('x', { model: 'm', query: queryOf(FAILED), loadRunnerFacts: fakeLookup }),
      (error) => error.telemetry === undefined);
  });

  it('runs as before with a Stratum that has no lookup', async () => {
    const { telemetry } = await runLocalClaudeAgent('x', { model: 'm', query: queryOf(INIT, DONE), loadRunnerFacts: async () => null });
    assert.deepEqual(telemetry, { durationMs: 12, model: 'claude-opus-5-6' });
  });

  it('says it once when the lookup cannot be loaded', async () => {
    const said = [];
    const load = createRunnerFactsLoader({ resolveBin: () => { throw new Error('no Stratum'); }, warn: (line) => said.push(line) });
    assert.equal(await load(), null);
    assert.equal(await load(), null);
    assert.equal(said.length, 1);
    assert.match(said[0], /no Stratum/);
  });

  it('lets no key, token or address through the real lookup', { skip: noLookup }, async () => {
    const home = mkdtempSync(join(tmpdir(), 'runner-record-'));
    const planted = ['sk-ant-api03-PLANTEDKEYPLANTEDKEY', 'planted-token-0123456789abcdef', 'planted.person@example.com'];
    try {
      writeFileSync(join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: planted[2], accessToken: planted[1] } }));
      const { telemetry } = await runLocalClaudeAgent(planted[0], { model: 'claude-sonnet-5-6', allowedTools: ['Read'], cwd: home,
        env: { HOME: home, CLAUDE_CONFIG_DIR: home, ANTHROPIC_API_KEY: planted[0], ANTHROPIC_AUTH_TOKEN: planted[1] },
        query: queryOf({ ...INIT, tools: ['Read', planted[0]], apiKeySource: planted[0], email: planted[2] }, DONE) });
      const text = JSON.stringify(telemetry.runner);
      for (const secret of planted) assert.equal(text.includes(secret), false, 'a planted secret came through');
      assert.equal(telemetry.runner.planned.runner.value, 'claude');
      assert.equal(telemetry.runner.used.model.value, 'claude-opus-5-6');
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});

describe('the step answer carries the record', () => {
  const stratum = (over) => ({ onEvent: () => () => {}, cancelAgentRun: async () => {}, agentRun: async () => ({ text: '' }), ...over });
  const step = { step_id: 's', agent: 'codex', output_fields: { summary: 'string' } };
  const telemetry = { durationMs: 5, model: 'gpt-x', effort: 'low', runner: RECORD };

  it('from a run through Stratum, successful or not', async () => {
    const done = await runAndNormalize(null, 'x', step, { stratum: stratum({
      agentRun: async () => ({ text: '{"summary":"ok"}', telemetry }) }) });
    assert.deepEqual(done.telemetry, telemetry);
    const boom = Object.assign(new Error('boom'), { telemetry });
    await assert.rejects(runAndNormalize(null, 'x', step, { stratum: stratum({ agentRun: async () => { throw boom; } }) }), (error) => {
      assert.deepEqual(error.telemetry, telemetry);
      return true;
    });
  });

  it('leaves out half a record, which Stratum would refuse', () => {
    assert.deepEqual(telemetryField({ model: 'm', runner: RECORD }), {});
    assert.deepEqual(telemetryField({ durationMs: 1, runner: RECORD }), {});
    assert.deepEqual(telemetryField({ durationMs: -1, model: 'm' }), {});
    assert.deepEqual(telemetryField({ durationMs: 1, model: 'm', other: 1 }), { telemetry: { durationMs: 1, model: 'm' } });
    assert.deepEqual(telemetryField(undefined), {});
  });

  for (const [name, message] of [['done', DONE], ['failed', FAILED]]) {
    it(`in a fan-out stage that is ${name}`, { skip: noLookup }, async () => {
      let envelope;
      const noop = () => {};
      await runConsumerIssuance({
        descriptor: { id: 'fan/0', step: 'fan', flow: 'build', generation: 1, epoch: 1, contract: null, itemIndex: 0, stage: 0, attempt: 1, dispatchToken: 'tok', agent: 'claude',
          do: 'x', policy: { isolation: 'none' }, item: {} },
        flowId: 'flow-1',
        stratum: stratum({ _localQuery: queryOf(INIT, message), audit: async () => ({}),
          stepDone: async (_flow, _id, answer) => { envelope = answer; return { status: 'completed' }; } }),
        artifacts: { hooks: {}, reconcileDescriptor: () => ({ action: 'execute', worktree: process.cwd() }),
          prepareIssuance: noop, reconcileAudit: noop, restoreToPreStageWitness: noop },
        localSpec: { flows: { build: { steps: [{ id: 'fan', fanout: { steps: [{ agent: 'claude', do: 'x' }] } }] } } },
        context: { cwd: process.cwd() },
        progress: { stepStart: noop, stepDone: noop, info: noop, debug: noop, warn: noop, toolUse: noop, toolSummary: noop, findings: noop },
        streamWriter: { write: noop },
      });
      if (name === 'done') assert.equal(envelope.failure, undefined);
      assert.equal('failure' in envelope, name === 'failed');
      assert.equal(envelope.telemetry.model, 'claude-opus-5-6');
      assert.equal(envelope.telemetry.runner.used.model.value, 'claude-opus-5-6');
    });
  }
});
