/**
 * BuildStreamWriter — appends JSONL events to .compose/build-stream.jsonl
 *
 * Used by build.js to emit build lifecycle events that the agent-server's
 * BuildStreamBridge tails and rebroadcasts via SSE.
 *
 * Sync I/O is intentional — JSONL lines are small and the CLI is already
 * I/O-bound on agent calls between writes.
 */

import { mkdirSync, appendFileSync, unlinkSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hideInFailures } from './mask-secrets.js';
import { stampDriver } from './build-stop.js';

/** Unknown prices make the running sum a lower bound. Keep a measured zero. */
export function completeCostOf(totals) {
  if (!Number.isFinite(totals?.cost_usd) || totals.usd_source === null) return undefined;
  return totals.usd_unknown_count === undefined || totals.usd_unknown_count === 0
    ? totals.cost_usd : undefined;
}

export class BuildStreamWriter {
  #path;
  #seq = 0;
  #featureCode;
  #flowId;
  #closed = false;
  #onEvent;

  /**
   * @param {string} composeDir  Path to .compose directory
   * @param {string} featureCode Feature code (e.g. 'STRAT-COMP-7')
   * @param {object} [opts]
   * @param {boolean} [opts.truncate=false] Truncate existing stream (fresh builds only, and only while no other build writes into it)
   * @param {string} [opts.flowId] Owning build flow for events without their own flow
   * @param {(event: object) => void} [opts.onEvent] hears every event as it is given
   */
  constructor(composeDir, featureCode, { truncate = false, flowId, onEvent } = {}) {
    this.#onEvent = onEvent;
    mkdirSync(composeDir, { recursive: true });
    this.#path = join(composeDir, 'build-stream.jsonl');
    this.#featureCode = featureCode;
    this.#flowId = flowId;

    // Only truncate on fresh builds — resumed builds append to existing stream
    if (truncate && existsSync(this.#path)) {
      unlinkSync(this.#path);
    }

    // On resume: read the last _seq from the existing JSONL so new events
    // have monotonically increasing _seq values. The SSE bridge deduplicates
    // on _seq, so restarting from 0 would cause all resumed events to be dropped.
    if (!truncate && existsSync(this.#path)) {
      try {
        // The highest number, not the last: another build may have written the last line, with numbers of its own.
        for (const [, seq] of readFileSync(this.#path, 'utf-8').matchAll(/"_seq":(\d+)/g)) this.#seq = Math.max(this.#seq, Number(seq) + 1);
      } catch {
        // Corrupt file — start from 0, bridge will handle duplicates
      }
    }
  }

  // Tool output can include a whole private document. Only the in-process
  // ownership check needs the reply, never the JSONL stream or the browser.
  reportToolResult(event) {
    this.#onEvent?.(event);
  }

  /**
   * Append a JSONL event with auto-incremented _seq and _ts fields.
   * @param {object} event  Event payload (must include `type`)
   */
  write(event) {
    this.#onEvent?.(event);
    const childFlowId = event.lane?.flowId ?? (event.type === 'build_stream_event' ? event.event?.flow_id : undefined);
    const flowId = event.flowId ?? childFlowId ?? this.#flowId;
    const parentFlowId = event.parentFlowId ?? (
      childFlowId === flowId && flowId !== this.#flowId ? this.#flowId : undefined
    );
    const driver = {};
    if (event.type === 'build_start' || event.type === 'build_resume') stampDriver(driver);
    const line = JSON.stringify({
      ...event,
      ...driver,
      ...(flowId ? { flowId } : {}),
      ...(parentFlowId ? { parentFlowId } : {}),
      _seq: this.#seq++,
      _ts: Date.now(),
    }, hideInFailures);
    appendFileSync(this.#path, line + '\n');
  }

  /**
   * Emit a capability_profile event noting the active template for a step.
   * Informational only — never blocks or fails the build.
   *
   * @param {string}        stepId        Step ID
   * @param {string}        agent         Full agent string, e.g. "claude:read-only-reviewer"
   * @param {string|null}   templateName  Template name, or null if no template
   * @param {string[]|null} allowedTools  Allowed tools list from template
   * @param {string[]|null} disallowedTools Disallowed tools list from template
   */
  writeCapabilityProfile(stepId, agent, templateName, allowedTools, disallowedTools) {
    this.write({
      type: 'capability_profile',
      stepId,
      agent,
      template: templateName,
      allowedTools,
      disallowedTools,
    });
  }

  /**
   * Emit a capability_violation event for informational audit.
   * Violations are never blocking in v1.
   *
   * @param {string} stepId       Step ID where the violation was detected
   * @param {string} agent        Full agent string
   * @param {string} templateName Active template name
   * @param {string} detail       Description of the violation
   * @param {'violation'|'warning'} [severity='violation']  Severity from checkCapabilityViolation
   */
  writeViolation(stepId, agent, templateName, detail, severity = 'violation') {
    this.write({
      type: 'capability_violation',
      stepId,
      agent,
      template: templateName,
      detail,
      severity,
    });
  }

  /**
   * Emit a policy_violation event for a pattern match on a step's response
   * (COMP-POLICY-CHECK-5). Suppressed matches are emitted too — the trace
   * measures both arms. Never blocking.
   *
   * @param {string}  stepId    Step whose response matched
   * @param {object}  record    Scan record from lib/policy-check.js#scanResponse
   * @param {string}  userMode  'AUTONOMOUS' | 'PACED' | 'SKILL_GATED'
   * @param {string|null} [featureCode] Feature this build is for
   * @param {string|null} [buildId]     Build correlation id
   */
  writePolicyViolation(stepId, record, userMode, featureCode = null, buildId = null) {
    this.write({
      type: 'policy_violation',
      stepId,
      rule: record.rule,
      matched: record.matched,
      suppressed: Boolean(record.suppressed),
      detail: record.reason,
      userMode,
      featureCode: featureCode ?? this.#featureCode ?? null,
      buildId,
    });
  }

  /**
   * Emit a per-step usage event with token and cost data (COMP-OBS-COST).
   *
   * @param {string} stepId    Step ID this usage belongs to
   * @param {object} usage     Usage object from result-normalizer
   * @param {number} usage.input_tokens
   * @param {number} usage.output_tokens
   * @param {number} [usage.cache_creation_input_tokens]
   * @param {number} [usage.cache_read_input_tokens]
   * @param {number} [usage.cost_usd]
   * @param {string|null} [usage.model]
   * @param {{ usdSource?: 'reported'|'estimated'|null }} [provenance]
   *   How the producer knows the amount. COMP-COST-OWNER S2: the cost and its
   *   provenance travel together or not at all.
   */
  writeUsage(stepId, usage, { usdSource = null } = {}) {
    // An amount is only emitted when something can say HOW it is known. Previously
    // this wrote `cost_usd: usage.cost_usd ?? 0` with no provenance at all, so a step
    // nobody could price arrived downstream as a hard 0 — indistinguishable from a
    // provider-reported free call, and rendered by the cockpit as `<$0.001`. Omitting
    // is what keeps unknown unknown; the consumer's schema makes `cost_usd` optional
    // precisely so this is expressible.
    const stated = (usdSource === 'reported' || usdSource === 'estimated')
      && typeof usage.cost_usd === 'number' && Number.isFinite(usage.cost_usd);
    this.write({
      type: 'step_usage',
      stepId,
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
      cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
      ...(stated ? { cost_usd: usage.cost_usd, usd_source: usdSource } : {}),
      model: usage.model ?? null,
    });
  }

  /**
   * Emit a gate_tier_result event for a step's tier classification result (COMP-OBS-GATES).
   *
   * @param {string}      stepId   Pipeline step ID (e.g. 'review', 'coverage_check')
   * @param {string}      tierId   Tier ID (e.g. 'T3')
   * @param {boolean}     passed   Whether this tier passed
   * @param {string|null} details  Optional summary / detail string
   */
  writeGateTier(stepId, tierId, passed, details = null) {
    this.write({
      type: 'gate_tier_result',
      stepId,
      tierId,
      passed,
      details,
    });
  }

  /**
   * Emit a health_score event with the composite score and dimension breakdown.
   * COMP-HEALTH item 118: emitted after build_end so consumers can display it.
   *
   * @param {number}   score      Composite score 0-100
   * @param {object}   breakdown  Per-dimension scores { dim: number }
   * @param {string[]} [missing]  Dimensions not scored (no signal available)
   */
  writeHealthScore(score, breakdown, missing = []) {
    this.write({
      type: 'health_score',
      score,
      breakdown,
      missing,
    });
  }

  /**
   * Write a build_end sentinel and mark the writer as closed.
   * Idempotent — calling multiple times writes exactly one build_end.
   * @param {string} [status='complete']  Build exit status
   * @param {object} [costTotals]         Optional cumulative cost/token totals
   */
  pause(detail = {}) {
    if (this.#closed) return;
    this.write({ type: 'build_paused', featureCode: this.#featureCode, ...detail });
    this.#closed = true;
  }

  close(status = 'complete', costTotals = null, notes = [], completionHeld = false) {
    if (this.#closed) return;
    this.#closed = true;
    const payload = { type: 'build_end', status, featureCode: this.#featureCode };
    if (status === 'complete' && completionHeld) payload.completionHeld = true;
    if (costTotals) {
      payload.total_input_tokens = costTotals.input_tokens ?? 0;
      payload.total_output_tokens = costTotals.output_tokens ?? 0;
      const total = completeCostOf(costTotals);
      if (total !== undefined) payload.total_cost_usd = total;
    }
    if (notes.length > 0) payload.notes = notes; // what the build did not do, in plain sentences
    this.write(payload);
  }

  /** @returns {string} Absolute path to the JSONL file */
  get filePath() {
    return this.#path;
  }
}
