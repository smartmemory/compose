import { catalog, tier, claudeDefault } from './helpers/model-catalog.js';
/**
 * build-stream-validate.test.js — STRAT-PAR-STREAM-CONSUMER-VALIDATE
 *
 * Table-driven tests for BuildStreamEvent envelope validation.
 * Covers the validator used by stratum-mcp-client.js#makeProgressHandler.
 *
 * Design: tests the pure validator function (build-stream-schema.js), not the
 * full StratumMcpClient integration. Integration is covered by the smoke test
 * (build-stream-smoke.test.js). Golden flow: valid → pass; invalid → drop.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { validateBuildStreamEvent, KNOWN_VERSIONS } from '../lib/build-stream-schema.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal valid v0.2.6 envelope builder */
function makeEnvelope(overrides = {}) {
  return {
    schema_version: '0.2.6',
    flow_id:        'flow-1',
    step_id:        'execute',
    seq:            0,
    ts:             '2026-04-29T00:00:00.000Z',
    kind:           'agent_relay',
    metadata:       { text: 'hello', role: 'assistant' },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Case 1: valid v0.2.6 envelope passes
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — valid envelopes', () => {
  it('accepts a well-formed v0.2.6 agent_relay envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope());
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('accepts v0.2.5 envelopes (backward-compat window)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({ schema_version: '0.2.5' }));
    assert.equal(result.valid, true, 'v0.2.5 should still be accepted for backward compat');
  });

  it('accepts a valid capability_profile metadata envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'capability_profile',
      metadata: {
        agent: 'claude:read-only-reviewer',
        template: 'read-only-reviewer',
        allowedTools: ['Read', 'Bash'],
        disallowedTools: ['Edit', 'Write'],
      },
    }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('accepts a valid step_usage metadata envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'step_usage',
      metadata: {
        stepId: 'execute',
        input_tokens: 1000,
        output_tokens: 500,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 200,
        cost_usd: 0.005,
        model: claudeDefault,
      },
    }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  // REGRESSION (2026-09-12): cost_usd is OPTIONAL. Codex reports no cost of its own,
  // so stratum's connector omits the key rather than stamping a false reported $0.
  // While this validator required it, stratum-mcp-client.js:477 warn-and-DROPPED every
  // codex usage event -- observed 6x in the 2026-09-12 live-fire run as
  // `dropping invalid BuildStreamEvent kind=step_usage ... must have required property
  // 'cost_usd'`. This is the real producer's shape, copied from that run.
  it('accepts a step_usage envelope with cost_usd OMITTED (the codex producer shape)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'step_usage',
      metadata: {
        stepId: 'review',
        input_tokens: 216385,
        output_tokens: 5836,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 214016,
        model: catalog.retired.codex[0],
      },
    }));
    assert.equal(result.valid, true, `codex step_usage must not be dropped, got: ${result.error}`);
  });

  it('accepts the effort Stratum names beside the model, and only as a word', () => {
    const usage = (effort) => validateBuildStreamEvent(makeEnvelope({
      kind: 'step_usage',
      metadata: { stepId: 'execute', input_tokens: 10, output_tokens: 5, model: claudeDefault, effort },
    }));
    assert.equal(usage('high').valid, true, usage('high').error);
    assert.equal(usage(3).valid, false);
  });

  // The three token fields stay REQUIRED: an event with no counts carries no
  // information and must still be rejected, so the relaxation above is narrow.
  it('still rejects step_usage missing a required token field', () => {
    for (const omit of ['stepId', 'input_tokens', 'output_tokens']) {
      const metadata = {
        stepId: 'review', input_tokens: 10, output_tokens: 20, model: tier('codex', 'budget').model,
      };
      delete metadata[omit];
      const result = validateBuildStreamEvent(makeEnvelope({ kind: 'step_usage', metadata }));
      assert.equal(result.valid, false, `omitting ${omit} must still be rejected`);
    }
  });

  // The producer STATES how it knows the amount. Before this field existed, the consumer
  // inferred provenance from cost_usd's presence, so an honest estimate was relabelled as
  // provider-reported spend -- which left an estimating producer no safe option but to omit
  // the cost, and this validator then dropped the event outright.
  it('accepts a step_usage envelope carrying an ESTIMATED cost with stated provenance', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'step_usage',
      metadata: {
        stepId: 'review',
        input_tokens: 216385,
        output_tokens: 5836,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 179200,
        cost_usd: 0.17813775,
        usd_source: 'estimated',
        model: catalog.retired.codex[0],
      },
    }));
    assert.equal(result.valid, true, `codex step_usage must not be dropped, got: ${result.error}`);
  });

  it('rejects a usd_source outside the stated vocabulary', () => {
    for (const bad of ['guessed', 'REPORTED', '', null, 0]) {
      const result = validateBuildStreamEvent(makeEnvelope({
        kind: 'step_usage',
        metadata: { stepId: 's', input_tokens: 1, output_tokens: 1, usd_source: bad },
      }));
      assert.equal(result.valid, false, `usd_source ${JSON.stringify(bad)} must be rejected`);
    }
  });

  it('accepts a valid build_end metadata envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'build_end',
      metadata: {
        status: 'complete',
        featureCode: 'STRAT-1',
        total_input_tokens: 5000,
        total_output_tokens: 2000,
        total_cost_usd: 0.05,
        notes: ['No test ran in this build.'],
      },
    }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('accepts reply_required: true on the envelope', () => {
    // Option A (STRAT-PAR-STREAM-CONSUMER-VALIDATE): reply_required is a valid boolean field.
    // None of the live 6 kinds use it today, but the schema must accept it for future kinds.
    const result = validateBuildStreamEvent(makeEnvelope({
      reply_required: true,
      kind: 'agent_relay',
      metadata: { text: 'awaiting answer', role: 'assistant' },
    }));
    assert.equal(result.valid, true, 'reply_required: true must be accepted by the envelope schema');
  });

  it('accepts reply_required: false on the envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope({ reply_required: false }));
    assert.equal(result.valid, true);
  });
});

// ---------------------------------------------------------------------------
// Case 2: missing schema_version drops with validation failure
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — missing required fields', () => {
  it('rejects envelope missing schema_version', () => {
    const env = makeEnvelope();
    delete env.schema_version;
    const result = validateBuildStreamEvent(env);
    assert.equal(result.valid, false, 'must reject missing schema_version');
    assert.ok(result.error.includes('schema_version'), `error should mention field: ${result.error}`);
  });

  it('rejects envelope missing flow_id', () => {
    const env = makeEnvelope();
    delete env.flow_id;
    const result = validateBuildStreamEvent(env);
    assert.equal(result.valid, false);
  });

  it('rejects envelope missing kind', () => {
    const env = makeEnvelope();
    delete env.kind;
    const result = validateBuildStreamEvent(env);
    assert.equal(result.valid, false);
  });

  it('rejects envelope missing metadata', () => {
    const env = makeEnvelope();
    delete env.metadata;
    const result = validateBuildStreamEvent(env);
    assert.equal(result.valid, false);
  });
});

// ---------------------------------------------------------------------------
// Case 3: unknown schema_version drops with warn
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — unknown schema_version', () => {
  it('rejects schema_version 0.1.0 (too old)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({ schema_version: '0.1.0' }));
    assert.equal(result.valid, false);
    assert.ok(result.error.includes('schema_version'), `error: ${result.error}`);
  });

  it('rejects schema_version 0.3.0 (future, not yet accepted)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({ schema_version: '0.3.0' }));
    assert.equal(result.valid, false);
  });

  it('KNOWN_VERSIONS set contains exactly 0.2.5, 0.2.6, 0.2.7 and 0.2.8', () => {
    assert.ok(KNOWN_VERSIONS.has('0.2.5'), '0.2.5 backward-compat');
    assert.ok(KNOWN_VERSIONS.has('0.2.6'), '0.2.6 backward-compat');
    assert.ok(KNOWN_VERSIONS.has('0.2.7'), '0.2.7 (STRAT-PAR-STREAM-TOOLDETAIL)');
    assert.ok(KNOWN_VERSIONS.has('0.2.8'), '0.2.8 current (_agent_run envelopes may omit flow_id)');
    assert.equal(KNOWN_VERSIONS.size, 4, 'no other versions accepted');
  });
});

// ---------------------------------------------------------------------------
// STRAT-PAR-STREAM-TOOLDETAIL: v0.2.7 + tool_result + enriched tool_use_summary
// tool_use_summary and tool_result ride the OPEN catch-all (no closed schema).
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — v0.2.7 tool detail', () => {
  it('accepts a well-formed v0.2.7 envelope', () => {
    const result = validateBuildStreamEvent(makeEnvelope({ schema_version: '0.2.7' }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('accepts a v0.2.7 tool_result envelope (open kind)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      schema_version: '0.2.7',
      kind: 'tool_result',
      metadata: { tool_use_id: 'toolu_42', ok: false, output: 'String not found in file' },
    }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('accepts a v0.2.7 tool_use_summary carrying raw input + tool_use_id', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      schema_version: '0.2.7',
      kind: 'tool_use_summary',
      metadata: {
        tool: 'Edit',
        summary: '/repo/app.py',
        ok: true,
        duration_ms: 0,
        input: { file_path: '/repo/app.py', old_string: 'a', new_string: 'b' },
        tool_use_id: 'toolu_42',
      },
    }));
    assert.equal(result.valid, true, `expected valid but got: ${result.error}`);
  });

  it('still rejects an unknown future version at the tool_result kind', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      schema_version: '0.3.0',
      kind: 'tool_result',
      metadata: { tool_use_id: 't', ok: true, output: 'x' },
    }));
    assert.equal(result.valid, false, 'unknown schema_version must still be rejected');
    assert.ok(result.error.includes('schema_version'), `error: ${result.error}`);
  });
});

// ---------------------------------------------------------------------------
// Case 4: mismatched metadata shape drops with warn
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — metadata shape mismatches (closed kinds)', () => {
  it('rejects capability_violation metadata missing required severity', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'capability_violation',
      metadata: {
        agent: 'claude',
        template: 'read-only-reviewer',
        detail: 'Edit is disallowed',
        // severity intentionally omitted
      },
    }));
    assert.equal(result.valid, false);
    assert.ok(result.error.includes('capability_violation'), `error: ${result.error}`);
  });

  it('rejects step_usage metadata with unknown extra field (additionalProperties: false)', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'step_usage',
      metadata: {
        stepId: 'review',
        input_tokens: 100,
        output_tokens: 50,
        cost_usd: 0.001,
        unexpected_field: 'this should not be here',
      },
    }));
    assert.equal(result.valid, false, 'additionalProperties must be rejected for step_usage');
  });

  it('rejects gate_tier_result metadata with wrong type for passed field', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'gate_tier_result',
      metadata: {
        stepId: 'review',
        tierId: 'T3',
        passed: 'yes',   // should be boolean
      },
    }));
    assert.equal(result.valid, false);
  });

  it('rejects health_score metadata with score > 100', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'health_score',
      metadata: {
        score: 150,   // out of range
        breakdown: { quality: 80 },
      },
    }));
    assert.equal(result.valid, false);
  });

  it('rejects build_end metadata with invalid status enum value', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'build_end',
      metadata: {
        status: 'success',   // not in enum: ['complete', 'killed', 'crashed', 'failed']
        featureCode: 'FEAT-1',
      },
    }));
    assert.equal(result.valid, false);
  });
});

// ---------------------------------------------------------------------------
// Case 5: open kinds (not in the closed set) pass with any metadata shape
// ---------------------------------------------------------------------------

describe('validateBuildStreamEvent — open kinds (metadata not closed)', () => {
  it('accepts agent_relay with arbitrary metadata fields', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'agent_relay',
      metadata: { text: 'hello', role: 'assistant', extra: 'any field ok' },
    }));
    assert.equal(result.valid, true, 'open kinds should not reject extra metadata fields');
  });

  it('accepts tool_use_summary with any shape', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'tool_use_summary',
      metadata: { tool: 'Read', summary: '/tmp/x', ok: true, duration_ms: 42, some_future_field: true },
    }));
    assert.equal(result.valid, true);
  });

  it('accepts agent_started with any shape', () => {
    const result = validateBuildStreamEvent(makeEnvelope({
      kind: 'agent_started',
      metadata: { agent: 'claude', model: claudeDefault, prompt_chars: 1000 },
    }));
    assert.equal(result.valid, true);
  });
});

// ---------------------------------------------------------------------------
// Producer↔consumer schema_version contract (COMP-RESUME follow-up)
// Guards the bug where consumers hard-pinned '0.2.5' and silently dropped the
// current producer's events.
// ---------------------------------------------------------------------------

describe('producer↔consumer schema_version contract', () => {
  it('KNOWN_VERSIONS accepts the current producer version 0.2.7 (and 0.2.5/0.2.6 compat)', () => {
    // Producer of record: stratum_mcp/events.py emits schema_version "0.2.7".
    assert.ok(KNOWN_VERSIONS.has('0.2.7'), 'consumers must accept the current producer version');
    assert.ok(KNOWN_VERSIONS.has('0.2.6'), 'backward-compat window retained');
    assert.ok(KNOWN_VERSIONS.has('0.2.5'), 'backward-compat window retained');
  });

  it('stream consumers gate on KNOWN_VERSIONS, never a hard-coded version literal', () => {
    // result-normalizer.js, build.js, and design-routes.js once used
    // `schema_version !== '0.2.5'`, dropping every 0.2.6 event end-to-end. They
    // must route through KNOWN_VERSIONS.has() so a producer bump can't silently
    // sever the stream. Strip line-comments first so explanatory comments that
    // mention the old literal don't false-trip the guard.
    const LITERAL_CMP = /schema_version\s*[!=]==\s*['"]0\.2\.\d+['"]/;
    // Drop only FULL-LINE comments (leading-whitespace `//`). Stripping from the
    // first `//` anywhere would truncate a code line containing a string literal
    // like "http://…", which could hide a real comparison after it.
    const stripLineComments = (s) => s.split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l)).join('\n');
    for (const rel of ['lib/result-normalizer.js', 'lib/build.js', 'server/design-routes.js']) {
      const src = stripLineComments(readFileSync(join(REPO, rel), 'utf8'));
      assert.equal(
        LITERAL_CMP.test(src), false,
        `${rel} compares schema_version to a version literal — use KNOWN_VERSIONS.has() instead`,
      );
    }
  });
});
