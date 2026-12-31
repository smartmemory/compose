import { COMPOSE_VERSION } from './compose-version.js';
import { PROVIDERS } from './agent-string.js';
/**
 * stratum-mcp-client.js — MCP protocol client for the Stratum TS engine.
 *
 * Spawns the configured TS MCP entrypoint and communicates via the MCP SDK
 * over stdio. This is for the build runner's plan/step_done
 * loop — distinct from server/stratum-client.js which uses CLI subcommands.
 *
 * Usage:
 *   const client = new StratumMcpClient();
 *   await client.connect();
 *   const dispatch = await client.plan(specPath, 'build', { featureCode: 'FEAT-1' });
 *   const ready = dispatch.ready[0];
 *   const next = await client.stepDone(dispatch.runId, ready.id, { output: result }, ready.dispatchToken);
 *   await client.close();
 */

import { routingIntegrityError } from './routing-runtime.js';
import { randomUUID } from 'node:crypto';
import { McpError, ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import YAML from 'yaml';
import { validateBuildStreamEvent } from './build-stream-schema.js';
import { appendEvent, resolveDispatchLedgerCwd } from './dispatch-ledger.js';
import { resolveStratumMcpConnection } from './stratum-engine.js';
import { scopedBuildId, scopedBuildWork } from './build-identity.js';
import { noteUnprotected, protectionOf } from './build-work/unprotected.js';
import { isDevin, loadDevinSwitch } from './devin-switch.js';
import { buildEnvironment } from './build-work/commands.js';
import { exactly } from './build-work/test-slot.js';
import { engineLogins, withoutServerKey } from './command-environment.js';
import { resolveStratumPolicyEnv } from './smartmemory-config.js';
import { agentAtWork, neverAnswered, programEnds } from './program-end.js';
import { fileURLToPath } from 'node:url';

const OWN_GROUP = fileURLToPath(new URL('./stratum-own-group.js', import.meta.url));

const RUNTIME_INPUT_REF = /^\$\.input\.([A-Za-z_][A-Za-z0-9_]*)$/;

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonemptyStringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function isBlockedDispatch(value) {
  const candidates = [
    value?.status,
    value?.outcome,
    value?.code,
    value?.error?.status,
    value?.error?.code,
  ];
  return candidates.some((candidate) => {
    const normalized = typeof candidate === 'string' ? candidate.toLowerCase() : '';
    return normalized === 'blocked'
      || normalized === 'budget_exhausted'
      || normalized === 'budget-exhausted';
  });
}

function attachDispatchId(value, dispatchId) {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return;
  try {
    Object.defineProperty(value, 'dispatchId', {
      configurable: true,
      enumerable: false,
      value: dispatchId,
    });
  } catch {
    // A frozen third-party value cannot carry metadata. Dispatch behavior still
    // wins over observability.
  }
}

/**
 * Resolve producer-owned authoring values that TS v1 deliberately requires to
 * be literals. Compose knows these values at plan time, so mutate a cloned spec
 * object before it crosses the MCP boundary instead of templating raw YAML.
 *
 * Only schema fields with literal-only v1 types are resolved here. Prompt/data
 * expressions remain engine-owned and are transmitted unchanged.
 *
 * @param {object} spec parsed Stratum specification
 * @param {object} inputs plan input envelope
 * @returns {object} a resolved clone; `spec` is never mutated
 */
export function resolvePlanSpecValues(spec, inputs = {}, runtimeProfiles = null) {
  const resolved = structuredClone(spec);
  // Templates saved by an earlier Compose carry their catalogue data under a `metadata` key, which the engine's
  // format does not have. It says nothing about the run, so it stays in the person's file and is not sent.
  if (resolved && typeof resolved === 'object') delete resolved.metadata;
  const literalAgent = (value) => {
    if (typeof value !== 'string') return null;
    const provider = value.split(':', 1)[0];
    return PROVIDERS.includes(provider) ? provider : null;
  };
  const inputValue = (value) => {
    if (typeof value !== 'string') return { matched: false, value };
    const match = RUNTIME_INPUT_REF.exec(value);
    return match ? { matched: true, value: inputs[match[1]] } : { matched: false, value };
  };
  // V4: the engine accepts only the bare provider literal, so a runtime agent
  // that carried a tier/template (e.g. --implementer=claude::critical) loses it
  // at resolution. Record the FULL stripped string, keyed by the enclosing step
  // id, so the invocation can recover the tier/capability profile compose-side.
  const recordProfile = (stepId, fullValue, literal) => {
    if (runtimeProfiles && typeof fullValue === 'string' && fullValue !== literal) {
      runtimeProfiles[stepId] = fullValue;
    }
  };

  for (const [flowName, flow] of Object.entries(resolved?.flows ?? {})) {
    if (flowName === 'entry' || !flow || typeof flow !== 'object') continue;
    for (const step of flow.steps ?? []) {
      const agent = inputValue(step.agent);
      if (agent.matched) {
        const literal = literalAgent(agent.value);
        if (!literal) {
          throw new TypeError(`runtime agent for step ${step.id} must resolve to ${PROVIDERS.join(', ')}`);
        }
        recordProfile(step.id, agent.value, literal);
        step.agent = literal;
      }

      const fanout = step.fanout;
      if (!fanout || typeof fanout !== 'object') continue;
      const preMerge = inputValue(fanout.pre_merge);
      if (preMerge.matched) {
        if (preMerge.value === undefined) delete fanout.pre_merge;
        else if (!Array.isArray(preMerge.value) || preMerge.value.some((item) => typeof item !== 'string')) {
          throw new TypeError(`runtime pre_merge for fanout ${step.id} must resolve to a string array`);
        } else fanout.pre_merge = [...preMerge.value];
      }
      for (const stage of fanout.steps ?? []) {
        const stageAgent = inputValue(stage.agent);
        if (!stageAgent.matched) continue;
        const literal = literalAgent(stageAgent.value);
        if (!literal) {
          throw new TypeError(`runtime agent for fanout ${step.id} must resolve to ${PROVIDERS.join(', ')}`);
        }
        // Keyed by the FANOUT step id — the consumer invocation looks up by
        // descriptor.step, not the inner stage.
        recordProfile(step.id, stageAgent.value, literal);
        stage.agent = literal;
      }
    }
  }
  return resolved;
}

/**
 * V4: resolve a step's agent profile from the merged runtime + static maps,
 * tolerating SCOPED ready ids. Ordinary subflow steps arrive with a scoped id
 * (e.g. `coverage_check/run_tests`) while the sidecar keys are the bare step id
 * (`run_tests`), so fall back to the last path segment. Returns undefined when
 * no profile applies (bare provider literal).
 */
export function resolveStepProfile(profiles, stepId) {
  if (!profiles || typeof profiles !== 'object' || !stepId) return undefined;
  if (profiles[stepId]) return profiles[stepId];
  const bare = String(stepId).split('/').pop();
  if (bare && profiles[bare]) return profiles[bare];
  return undefined;
}

/** The stratum MCP surface version compose's request vocabulary requires.
 *  Pinned in stratum at ts/contracts/mcp-surface.json ("surface": 20, receipt.detail)
 *  and asserted by ts/tests/mcp/contracts-grammar.test.ts. Package versions bump at release. */
export const REQUIRED_STRATUM_SURFACE = 20;
export const REQUIRED_STRATUM_RANGE = '>=0.5.2';

/**
 * Build the TS `stratum_agent_run` request from an agent string + compose-side
 * options. Capability restrictions and reasoning are execution requirements,
 * not telemetry: preserve them on the wire. The server validates provider
 * support, and refuses unsupported options instead of silently dropping them.
 */
/**
 * Compose's DERIVED transport for an agent run — a deterministic rule over compose's own
 * inputs, not an observation: stratum reports no transport on its `ConnectorResult`
 * (stratum/ts/src/connectors/base.ts). Owning a process group requires exec, and a
 * `cancellationId` is what asks for one (stratum/ts/src/connectors/codex.ts), so a codex
 * run with an id is exec. Without an id the server may select either transport
 * (including through its own environment), so derive unknown. Only codex has two transports; every
 * other provider derives null. The `_derived` suffix carries the distinction, so a later
 * reader does not mistake this for ground truth (C33).
 */
export function derivedTransport(agentType, cancellationId) {
  const provider = String(agentType ?? 'claude').split(':', 1)[0] || 'claude';
  if (provider !== 'codex') return null;
  return cancellationId ? 'exec' : 'unknown';
}

export function buildAgentRunRequest(agentType, prompt, opts = {}) {
  const provider = String(agentType ?? 'claude').split(':', 1)[0] || 'claude';
  return {
    agent: provider,
    prompt,
    cwd: opts.cwd ?? process.cwd(),
    ...(opts.modelID ? { model: opts.modelID } : {}),
    ...(opts.sandboxMode ? { sandboxMode: opts.sandboxMode } : {}),
    ...(opts.allowedTools !== undefined ? { allowedTools: opts.allowedTools } : {}),
    ...(opts.disallowedTools !== undefined ? { disallowedTools: opts.disallowedTools } : {}),
    ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}),
    ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
    ...(opts.isolated !== undefined ? { isolated: opts.isolated } : {}),
    ...(opts.systemPrompt !== undefined ? { systemPrompt: opts.systemPrompt } : {}),
    ...(opts.cancellationId !== undefined ? { cancellationId: opts.cancellationId } : {}),
    ...(opts.flow !== undefined ? { flow: opts.flow } : {}),
  };
}

export class StratumError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'StratumError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The MCP client library hands on a notification one turn after it reads it, but an answer at once, and with the answer it
 * forgets who listened. So an event read together with the answer to its call would be dropped. An answer waits the same turn.
 */
function keepEventsBeforeAnswers(transport) {
  const handOn = transport.onmessage;
  transport.onmessage = (message, ...rest) => {
    if (message?.method === undefined) Promise.resolve().then(() => handOn(message, ...rest)).catch((error) => transport.onerror?.(error));
    else handOn(message, ...rest);
  };
}

export class StratumMcpClient {
  #client = null;
  #transport = null;
  #opened = {};
  #connected = false;
  #projectCwd = undefined;
  #toolNames = null;
  #agentFields = null;
  #toolFields = null;
  // STRAT-PAR-STREAM: subscribers keyed by `${flowId}::${stepId}` → Set<handler>
  #eventSubs = new Map();

  #recordAgentDispatch(dispatchId, agentType, opts, resultOrError, outcome, elapsedMs, dispatchMeta = {}) {
    try {
      const context = opts.telemetry && typeof opts.telemetry === 'object'
        ? opts.telemetry
        : {};
      const returnedTelemetry = resultOrError?.telemetry
        && typeof resultOrError.telemetry === 'object'
        ? resultOrError.telemetry
        : {};
      const usage = resultOrError?.usage && typeof resultOrError.usage === 'object'
        ? resultOrError.usage
        : {};
      // COMP-COST-OWNER: connectors report the true input/output detail and the
      // cost's provenance BESIDE the Budget-shaped usage — the same seam
      // #recordRoutingEvidence already prefers (STRAT-USAGE-SPLIT, ~:880). This row
      // used to hardcode both token fields to null, so EVERY stratum-routed dispatch
      // recorded a bare total. Measured 2026-09-14: `tokens_in` null on 36/39 claude
      // rows and 6/6 codex rows, which is why 449,116 historical unpriced tokens can
      // never be repriced — input and output differ by 6x on terra.
      const split = resultOrError?.split && typeof resultOrError.split === 'object'
        ? resultOrError.split
        : {};
      const provider = String(agentType ?? 'claude').split(':', 1)[0] || 'claude';
      const cacheRead = finiteOrNull(split.cacheRead);
      const cacheCreation = finiteOrNull(split.cacheCreation);
      // tokens_in is the input the call paid for. Claude reports uncached input, cache reads
      // and cache writes as three disjoint counts, so its true input is their sum; codex's
      // split.input already INCLUDES its cache reads (stratum codex.ts, OpenAI dialect), so
      // it is taken as is. Measured 2026-11-01 (COMP-PIPE-EDIT-CHAT-PANE-1 L4): a 141K-token
      // claude turn was recorded as tokens_in 2.
      const tokensIn = finiteOrNull(split.input) === null ? null
        : provider === 'claude' ? split.input + (cacheRead ?? 0) + (cacheCreation ?? 0) : split.input;
      const effortIntended = Object.hasOwn(context, 'effort_intended')
        ? nonemptyStringOrNull(context.effort_intended)
        : nonemptyStringOrNull(opts.effort);
      const event = {
        kind: 'dispatch',
        dispatch_id: dispatchId,
        site: nonemptyStringOrNull(context.site) ?? 'unattributed',
        agent: provider,
        outcome,
        model: nonemptyStringOrNull(returnedTelemetry.model)
          ?? nonemptyStringOrNull(usage.model),
        effort_intended: effortIntended,
        effort_executed: nonemptyStringOrNull(returnedTelemetry.effort),
        tokens_in: tokensIn,
        tokens_out: finiteOrNull(split.output),
        // NOT recomputed from the split: `tokens` is the connector's own total and
        // the two can legitimately differ (codex keeps OpenAI's raw dialect, where
        // input_tokens INCLUDES cached_input_tokens). Deriving it here would change
        // the field's meaning silently.
        tokens_total: finiteOrNull(usage.tokens),
        usd: finiteOrNull(usage.usd),
        // An ESTIMATED dollar must never reach a consumer looking like a reported
        // one. Absent provenance stays null — unknown, not a claim.
        usd_source: nonemptyStringOrNull(resultOrError?.usdSource),
        duration_ms: finiteOrNull(usage.ms)
          ?? finiteOrNull(returnedTelemetry.durationMs)
          ?? finiteOrNull(elapsedMs),
        // C51: the cancellationId that decides the transport is minted later and
        // locally, inside #invokeAgentRun, so the builder cannot see it. The fact is
        // derived where the id is minted and handed forward on `dispatchMeta`.
        transport_derived: dispatchMeta.transportDerived ?? null,
      };
      if (cacheRead !== null) event.tokens_cache_read = cacheRead;
      if (cacheCreation !== null) event.tokens_cache_creation = cacheCreation;
      for (const [field, value] of [
        ['build_id', context.build_id],
        ['feature_code', context.feature_code],
        ['step_id', context.step_id],
        // Only explicit execution identity. No inference from a label, quota or nearby timestamp.
        ['session_id', returnedTelemetry.session_id ?? context.session_id],
        ['seat_id', returnedTelemetry.seat_id ?? context.seat_id],
      ]) {
        if (nonemptyStringOrNull(value) !== null) event[field] = value;
      }
      if (finiteOrNull(context.attempt) !== null) event.attempt = context.attempt;
      // The connection's folder comes before the run's: an agent may run in a worktree of the project.
      const project = resolveDispatchLedgerCwd(context.project_cwd, this.#projectCwd, opts.cwd);
      if (project) appendEvent(project, event);
    } catch {
      // Dispatch capture is fail-open by contract.
    }
  }

  async #dispatchAgentRun(agentType, prompt, opts, callOpts) {
    const { routingCalls, ...transportOpts } = opts;
    opts = routingCalls ? transportOpts : opts;
    const dispatchId = randomUUID();
    const intent = routingCalls?.begin({ callId: dispatchId, transport: 'mcp', provider: String(agentType ?? 'claude').split(':')[0], model: opts.modelID, effort: opts.effort });
    const startedAt = Date.now();
    // Carries facts #invokeAgentRun derives after the event builder's inputs are
    // fixed — today only the transport (C51). Mutated in place by the invoke below.
    const dispatchMeta = { observing: Boolean(intent) };
    try {
      const result = await this.#invokeAgentRun(agentType, prompt, opts, callOpts, dispatchMeta);
      this.#recordAgentDispatch(
        dispatchId,
        agentType,
        opts,
        result,
        isBlockedDispatch(result) ? 'blocked' : 'ok',
        Date.now() - startedAt,
        dispatchMeta,
      );
      attachDispatchId(result, dispatchId);
      if (intent) await routingCalls.finish(intent, { value: result, launched: dispatchMeta.launched, returned: true });
      return result;
    } catch (error) {
      if (intent && routingIntegrityError(error)) { attachDispatchId(error, dispatchId); throw error; }
      this.#recordAgentDispatch(
        dispatchId,
        agentType,
        opts,
        error,
        isBlockedDispatch(error) ? 'blocked' : 'error',
        Date.now() - startedAt,
        dispatchMeta,
      );
      attachDispatchId(error, dispatchId);
      if (intent) {
        const returned = !dispatchMeta.launched || Boolean(dispatchMeta.returned)
          && !['CANCELLATION_UNCONFIRMED', 'CANCELLATION_TEARDOWN_TIMEOUT'].includes(error?.code);
        await routingCalls.finish(intent, { value: error, failed: true, launched: Boolean(dispatchMeta.launched),
          returned, termination: dispatchMeta.termination });
        if (!returned && dispatchMeta.outcome) routingCalls.observeLate?.(intent, dispatchMeta.outcome, () => Boolean(dispatchMeta.returned));
      }
      throw error;
    }
  }

  async #invokeAgentRun(agentType, prompt, opts, callOpts, dispatchMeta = {}) {
    const signal = opts.signal;
    // `flow` REQUIRES a cancellationId server-side (stratum/ts/src/mcp/server.ts:182-186):
    // without an owned process group there is nothing for a cross-process cancel to kill.
    // Minting one without a signal is inert locally — the abort path below is armed only by
    // `signal` — but it is what makes the run reachable from another process at all.
    const cancellationId = opts.cancellationId ?? ((signal || opts.flow) ? randomUUID() : undefined);
    // C51: derive the transport HERE, where the id exists, and hand it to the ledger row.
    dispatchMeta.transportDerived = derivedTransport(agentType, cancellationId);
    const request = buildAgentRunRequest(agentType, prompt, { ...opts, cancellationId });
    signal?.throwIfAborted();
    // Probe under the same deadline as execution. No run has been dispatched yet,
    // so aborting a stalled probe requires no server cancellation acknowledgement.
    if (this.#connected) {
      if (!this.#agentFields) {
        const listed = await abortable(this.#client.listTools(undefined, { signal }), signal);
        const tool = listed.tools.find(entry => entry.name === 'stratum_agent_run');
        this.#agentFields = new Set(Object.keys(tool?.inputSchema?.properties ?? {}));
      }
      const missing = Object.keys(request).filter(key => !this.#agentFields.has(key));
      if (missing.length) {
        const installed = this.#client.getServerVersion()?.version ?? 'unknown';
        throw new StratumError('UNSUPPORTED_AGENT_OPTIONS',
          `Installed Stratum ${installed} does not support ${missing.join(', ')} required by this call; ` +
          `required execution surface: ${REQUIRED_STRATUM_SURFACE} `
          + `(@smartmemory/stratum ${REQUIRED_STRATUM_RANGE}).`, '');
      }
    }
    signal?.throwIfAborted();
    if (programEnds()) await neverAnswered();
    await this.#noteDevin(agentType);
    const teardownMs = opts.cancellationTimeoutMs ?? Number(process.env.COMPOSE_CANCEL_TIMEOUT_MS ?? 15000);
    dispatchMeta.launched = true;
    const rpc = this.#callTool('stratum_agent_run', request, dispatchMeta.observing
      ? { ...callOpts, onRoutingReturn: () => { dispatchMeta.returned = true; } } : callOpts);
    // Keep the original rejection intact, including on a dead transport. Only an
    // explicit abort initiates cancellation; a failed RPC alone must remain retryable.
    const outcome = rpc.then(value => { dispatchMeta.returned = true; return { value }; }, error => {
      // A protocol agent error is a returned result. A broken transport proves no teardown.
      dispatchMeta.returned ||= error instanceof StratumError && Boolean(error.detail);
      return { error };
    });
    dispatchMeta.outcome = outcome;
    const over = cancellationId ? agentAtWork(async () => { await this.cancelAgentRun(cancellationId); await outcome; }) : () => {};
    let cancellation;
    let rejectAbort;
    const aborted = new Promise((_resolve, reject) => { rejectAbort = reject; });
    const cancel = () => {
      cancellation ??= (async () => {
        let ack;
        try {
          ack = await cancellationDeadline(this.cancelAgentRun(cancellationId), teardownMs, 'Cancellation acknowledgement');
        } catch (error) {
          if (error?.code === 'CANCELLATION_TEARDOWN_TIMEOUT') throw error;
          throw new StratumError('CANCELLATION_UNCONFIRMED', `Foreground cancellation could not be acknowledged: ${error.message}`, '');
        }
        if (!['cancelled', 'already_cancelled', 'already_complete', 'already_error', 'not_found'].includes(ack?.status)) {
          throw new StratumError('CANCELLATION_UNCONFIRMED',
            `Stratum did not confirm foreground termination (${ack?.status ?? 'missing status'})`, '');
        }
        const settled = await cancellationDeadline(outcome, teardownMs, 'Original agent RPC after cancellation acknowledgement');
        dispatchMeta.termination = { acknowledgement: ack, rpcSettled: true };
        const error = new Error('Agent execution cancelled after termination was acknowledged');
        error.name = 'AbortError';
        for (const key of ['usage', 'telemetry', 'split', 'usdSource']) {
          if ((settled.error ?? settled.value)?.[key] !== undefined) error[key] = (settled.error ?? settled.value)[key];
        }
        throw error;
      })();
      cancellation.catch(rejectAbort);
    };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    try {
      const settled = await Promise.race([outcome, aborted]);
      if (cancellation) await cancellation;
      if (settled.error && programEnds()) await neverAnswered(); // ended with this program: the step runs again
      if (settled.error) throw settled.error;
      return settled.value;
    } finally { over(); signal?.removeEventListener('abort', cancel); }
  }

  /** On the record before Devin starts: a program that dies meanwhile must not hide it. A refusal is Stratum's own to give, by the run. */
  async #noteDevin(agentType) {
    const work = scopedBuildWork();
    if (!work || !isDevin(agentType)) return;
    try {
      const { check } = await loadDevinSwitch({ cwd: this.#projectCwd ?? work.project });
      noteUnprotected(check({ cwd: work.cwd, env: buildEnvironment({}) }));
    } catch (error) { console.warn('[build] Devin: ' + error.message); }
  }

  /**
   * Subscribe to BuildStreamEvent push notifications scoped to a (flowId, stepId).
   * Handler receives a parsed BuildStreamEvent envelope. Returns an unsubscribe fn.
   *
   * Events arrive only while an agent tool call for that scope is in flight —
   * the underlying transport is MCP progress tied to an active request.
   *
   * @param {string} flowId
   * @param {string} stepId
   * @param {(event: object) => void} handler
   * @returns {() => void} unsubscribe
   */
  onEvent(flowId, stepId, handler) {
    const key = `${flowId}::${stepId}`;
    let set = this.#eventSubs.get(key);
    if (!set) {
      set = new Set();
      this.#eventSubs.set(key, set);
    }
    set.add(handler);
    return () => {
      const s = this.#eventSubs.get(key);
      if (!s) return;
      s.delete(handler);
      if (s.size === 0) this.#eventSubs.delete(key);
    };
  }

  /**
   * Internal: dispatch a parsed BuildStreamEvent to subscribers for its scope.
   * Errors in handlers are logged and swallowed — push delivery is best-effort.
   */
  #dispatchEvent(event) {
    if (!event || typeof event !== 'object') return;
    const { flow_id, step_id } = event;
    if (!flow_id || !step_id) return;
    const set = this.#eventSubs.get(`${flow_id}::${step_id}`);
    if (!set || set.size === 0) return;
    for (const h of set) {
      try { h(event); } catch (err) {
        console.error('[stratum-mcp-client] onEvent handler threw:', err);
      }
    }
  }

  /**
   * Build the onprogress callback for a tool call. Parses the
   * notification.message field as JSON and dispatches if it looks like a
   * BuildStreamEvent (schema_version + kind). Other progress payloads are
   * ignored.
   */
  #makeProgressHandler(callCorrelationId) {
    return (progress) => {
      const msg = progress?.message;
      if (typeof msg !== 'string' || msg.length === 0) return;
      let parsed;
      try { parsed = JSON.parse(msg); } catch { return; }
      // Discriminator: BuildStreamEvent has schema_version + kind + flow_id + step_id
      if (!parsed || typeof parsed !== 'object') return;
      if (typeof parsed.kind !== 'string') return;
      // The onprogress handler is bound to ONE tool call, so an envelope belongs
      // to this call iff its flow_id is either (a) ABSENT (undefined) — the TS
      // agent_run wire shape carries no correlation_id (see buildAgentRunRequest),
      // so stamp this call's id — or (b) already EQUAL to this call's correlation
      // id (python echo parity). V6/F7: any OTHER producer-set flow_id is a
      // misroute (one call's stream must never leak into another's subscriber) —
      // drop it. A present-but-falsy flow_id ('' / null / 0) is malformed, NOT
      // absent: it is dropped+warned, never laundered into a stamped valid event.
      if (callCorrelationId) {
        if (parsed.flow_id === undefined) {
          parsed.flow_id = callCorrelationId;
        } else if (parsed.flow_id !== callCorrelationId) {
          console.warn(
            `[stratum-mcp-client] dropping misrouted BuildStreamEvent:` +
            ` flow_id=${parsed.flow_id} does not match call ${callCorrelationId}`,
          );
          return;
        }
      }
      // STRAT-PAR-STREAM-CONSUMER-VALIDATE: validate envelope before forwarding.
      // On failure: warn and drop — never throw. Consumer must remain robust to
      // producer drift. Non-BuildStreamEvent payloads are silently ignored above.
      const validation = validateBuildStreamEvent(parsed);
      if (!validation.valid) {
        console.warn(
          `[stratum-mcp-client] dropping invalid BuildStreamEvent` +
          ` kind=${parsed.kind} schema_version=${parsed.schema_version}:`,
          validation.error
        );
        return;
      }
      this.#dispatchEvent(parsed);
    };
  }

  /**
   * Spawn the TS Stratum MCP server and establish a connection.
   * @param {object} [opts]
   * @param {string} [opts.command] - Override binary (for testing)
   * @param {string[]} [opts.args] - Override args
   * @param {string}   [opts.cwd]  - Working directory for the subprocess
   */
  async connect(opts = {}) {
    if (this.#connected) return;
    this.#opened = opts;

    const defaults = resolveStratumMcpConnection(opts.cwd);
    const command = opts.command ?? defaults.command;
    const args = opts.args ?? defaults.args;

    const transportOpts = process.platform === 'win32' ? { command, args, stderr: 'pipe' }
      : { command: process.execPath, args: [OWN_GROUP, command, ...args], stderr: 'pipe' };
    if (opts.cwd ?? defaults.cwd) transportOpts.cwd = opts.cwd ?? defaults.cwd;
    this.#projectCwd = transportOpts.cwd;
    // Inherit the parent environment. Given no `env`, StdioClientTransport
    // supplies only the MCP SDK's 6-var default allowlist
    // (HOME/LOGNAME/PATH/SHELL/TERM/USER), which strips the auth context the
    // spawned Stratum TS MCP → claude agent needs. Once credentials moved
    // to the macOS keychain, that stripped env stopped authenticating and every
    // agent step failed with `403 forbidden / "Request not allowed"`. Pass the
    // full env through; the stratum connector scrubs SENSITIVE_ENV_VARS
    // (API keys, CLAUDECODE) before it spawns the agent.
    // GOV-COMPOSE-SEAM-1 step 0: hand Stratum the SmartMemory coordinates from
    // `.compose/compose.json` so its enforcement events and Compose's ingest
    // events land in one workspace. Resolved from config, not inherited from the
    // ambient shell, and `{}` when the coupling is off — so a workspace without
    // the `smartmemory` block spawns a byte-identical env to before this change.
    // Must be in the SPAWN env: Stratum's policy client reads process.env once,
    // at construction.
    const policyEnv = resolveStratumPolicyEnv(opts.cwd ?? defaults.cwd ?? process.cwd());
    const buildId = scopedBuildId();
    // In a build it gets no other credential than the logins of the agents and the SmartMemory key it reports with.
    const env = { ...(opts.env ?? process.env), ...policyEnv, ...(buildId && { COMPOSE_BUILD_ID: buildId }) };
    transportOpts.env = withoutServerKey(buildEnvironment(env, [...engineLogins(env), ...(opts.keep ?? [])]));
    this.#transport = new StdioClientTransport(transportOpts);

    this.#client = new Client(
      { name: 'compose-build', version: COMPOSE_VERSION },
      { capabilities: {} }
    );

    await this.#client.connect(this.#transport);
    keepEventsBeforeAnswers(this.#transport);
    this.#connected = true;
    this.#toolNames = null;
    this.#agentFields = null;
    this.#toolFields = null;
  }

  /** A second engine process on the same runs, with these variables more. The caller closes it. */
  async beside(env) {
    const twin = new StratumMcpClient();
    await twin.connect({ ...this.#opened, env: { ...(this.#opened.env ?? process.env), ...env }, keep: exactly(env) });
    return twin;
  }

  /** Kill subprocess and clean up. */
  async close() {
    if (!this.#connected) return;
    try {
      await this.#client.close();
    } catch {
      // Ignore close errors — process may already be dead
    }
    this.#client = null;
    this.#transport = null;
    this.#connected = false;
    this.#toolNames = null;
    this.#agentFields = null;
    this.#toolFields = null;
  }

  /** Feature-detect an MCP tool once per connection. Listing failures mean absent. */
  async hasTool(name) {
    if (this.#toolNames) return this.#toolNames.has(name);
    const client = (process.env.NODE_ENV === 'test' && this._testClient) || this.#client;
    if (!client || (!this.#connected && !(process.env.NODE_ENV === 'test' && this._testClient))) {
      return false;
    }
    try {
      const listed = await client.listTools();
      this.#toolNames = new Set(
        (Array.isArray(listed?.tools) ? listed.tools : [])
          .map((tool) => tool?.name)
          .filter((toolName) => typeof toolName === 'string'),
      );
      return this.#toolNames.has(name);
    } catch {
      return false;
    }
  }

  /**
   * Call an MCP tool and return the parsed JSON result.
   * @param {string} toolName
   * @param {object} args
   * @param {object} [opts]
   * @param {boolean} [opts.subscribeProgress] - if true, attach onprogress to demux BuildStreamEvents
   * @returns {Promise<any>}
   */
  async #callTool(toolName, args, opts = {}) {
    // Allow test-injected client to bypass real connection requirement.
    // Gated on NODE_ENV=test so production code cannot accidentally redirect calls.
    const client = (process.env.NODE_ENV === 'test' && this._testClient) || null;
    if (!client && !this.#connected) {
      throw new Error('StratumMcpClient not connected. Call connect() first.');
    }

    const callArgs = { name: toolName, arguments: args };
    const requestOpts = {};
    if (opts.subscribeProgress) {
      // Long-running tool calls may stream events for many minutes.
      // Use generous timeouts and reset on each progress notification.
      requestOpts.onprogress = this.#makeProgressHandler(opts.correlationId);
      requestOpts.resetTimeoutOnProgress = true;
      requestOpts.timeout = 600_000; // 10 min per heartbeat
      requestOpts.maxTotalTimeout = 24 * 60 * 60 * 1000; // 24h hard cap
    }

    const result = await (client ?? this.#client).callTool(callArgs, undefined, requestOpts).catch(error => {
      if (error instanceof McpError && ![ErrorCode.ConnectionClosed, ErrorCode.RequestTimeout].includes(error.code)) opts.onRoutingReturn?.();
      if (error?.data && typeof error.data === 'object') {
        // C11: `error.code` arrives as the JSON-RPC numeric code and callers
        // then overwrite it with the engine's string code. Keep the numeric one
        // reachable instead of destroying it.
        if (error.data.code !== undefined && typeof error.code === 'number') error.rpcCode = error.code;
        for (const key of ['code', 'usage', 'split', 'usdSource', 'stderr', 'telemetry', 'writeProtection']) {
          if (error.data[key] !== undefined) error[key] = error.data[key];
        }
        if (error.usage) error.usage = failureUsage(error);
      }
      noteUnprotected(protectionOf(error));
      throw error;
    });

    opts.onRoutingReturn?.();
    // TS stratum returns the payload as native MCP structured content and also
    // mirrors it as JSON text. Prefer the native object, retaining text parsing
    // for servers that only provide the baseline MCP content array.
    const structuredContent = result.structuredContent;
    const hasStructuredContent = structuredContent
      && typeof structuredContent === 'object'
      && !Array.isArray(structuredContent);
    const textContent = result.content?.find(c => c.type === 'text');
    if (!hasStructuredContent && !textContent) {
      throw new StratumError('EMPTY_RESPONSE', `Tool ${toolName} returned no text content`, '');
    }

    // MCP isError flag indicates tool-level failure
    if (result.isError) {
      const message = textContent?.text ?? JSON.stringify(structuredContent);
      throw new StratumError('TOOL_ERROR', message, '');
    }

    let parsed = structuredContent;
    if (!hasStructuredContent) {
      try {
        parsed = JSON.parse(textContent.text);
      } catch {
        // Try to extract JSON from text that may have surrounding prose
        const jsonMatch = textContent.text.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            parsed = JSON.parse(jsonMatch[0]);
          } catch {
            throw new StratumError('PARSE_ERROR', `Tool ${toolName} returned invalid JSON`, textContent.text);
          }
        } else {
          throw new StratumError('PARSE_ERROR', `Tool ${toolName} returned invalid JSON`, textContent.text);
        }
      }
    }

    // Every answer can say it: a run, its cancellation, a step, a flow that stopped.
    noteUnprotected(protectionOf(parsed) ?? protectionOf(parsed.error));

    // Check for Stratum error envelope
    if (parsed.status === 'error' || parsed.error) {
      const err = parsed.error ?? parsed;
      const error = new StratumError(err.code ?? 'STRATUM_ERROR', err.message ?? 'Stratum tool call failed', err.detail ?? '');
      for (const key of ['usage', 'split', 'usdSource', 'stderr', 'telemetry', 'writeProtection']) {
        if ((parsed[key] ?? err[key]) !== undefined) error[key] = parsed[key] ?? err[key];
      }
      if (error.usage) error.usage = failureUsage(error);
      throw error;
    }

    return parsed;
  }

  /**
   * Start a flow. Returns the first step dispatch.
   * @param {string|object} spec - Parsed spec or inline YAML content
   * @param {string} flow - Flow name within the spec
   * @param {object} inputs - Flow input values
   * @param {{workspaceRoot?: string, learnHome?: string}} opts `learnHome`: the project whose lessons the run uses and
   *   teaches, when `workspaceRoot` is a private copy of it
   * @returns {Promise<object>} Step dispatch response
   */
  async plan(spec, flow, inputs, opts = {}) {
    const parsedSpec = typeof spec === 'string' ? YAML.parse(spec) : spec;
    const resolvedSpec = resolvePlanSpecValues(parsedSpec, inputs);
    // D4: the engine jails file predicates (file_exists / file_contains in
    // ensures) to a workspace root and fails closed ("file function requires a
    // workspace root") without one. Pass the target repo so deterministic
    // artifact ensures on ordinary steps evaluate. Persisted on the run, so
    // resume needs no re-send.
    const sendHome = typeof opts.learnHome === 'string' && await this.#accepts('stratum_plan', 'learnHome');
    if (typeof opts.learnHome === 'string' && !sendHome) {
      console.warn('[stratum] If learning is on in this project: this build gets no lessons and teaches none, because the installed Stratum does not say that it can use those of the original project. Update Stratum.');
    }
    return this.#callTool('stratum_plan', {
      spec: resolvedSpec,
      input: inputs,
      ...(typeof opts.workspaceRoot === 'string' && opts.workspaceRoot.length > 0
        ? { workspaceRoot: opts.workspaceRoot }
        : {}),
      ...(sendHome ? { learnHome: opts.learnHome } : {}),
      // GOV-COMPOSE-SEAM-1: the engine arg is `policy_step_selector`, NOT
      // `step_selector` — the latter is the field inside a bundle rule, and a
      // caller selector can only narrow a rule's own selector (intersection),
      // never widen it. Nothing passes these yet; `consume-bundle` (step 2)
      // is the consumer, and is gated on the canon step landing first.
      ...(opts.policyBundle !== undefined ? { policy_bundle: opts.policyBundle } : {}),
      ...(typeof opts.policyStepSelector === 'string' && opts.policyStepSelector.length > 0
        ? { policy_step_selector: opts.policyStepSelector }
        : {}),
    });
  }

  /**
   * What a retry of a run would do: go on with it, or start again. Read-only. Takes what `plan` takes.
   * @param {{runId?: string, workspaceRoot?: string, startOver?: boolean}} opts
   */
  async retryPreview(spec, inputs, { runId, workspaceRoot, startOver } = {}) {
    const parsedSpec = typeof spec === 'string' ? YAML.parse(spec) : spec;
    return this.#callTool('stratum_retry_preview', {
      spec: resolvePlanSpecValues(parsedSpec, inputs),
      input: inputs,
      ...(runId ? { runId } : {}),
      ...(workspaceRoot ? { workspaceRoot } : {}),
      ...(startOver ? { startOver: true } : {}),
    });
  }

  /**
   * Resume an in-progress flow. Returns the current step dispatch.
   * @param {string} flowId
   * @returns {Promise<object>} Step dispatch response (same format as plan/stepDone)
   */
  async resume(flowId) {
    return this.#callTool('stratum_resume', { runId: flowId });
  }

  /**
   * Report step completion. Returns next step dispatch or completion.
   * @param {string} flowId
   * @param {string} stepId
   * @param {object} result - Step result (must match output_contract)
   * @param {string} [dispatchToken] - Engine-issued ready-entry issuance token to echo
   * @returns {Promise<object>}
   */
  async stepDone(flowId, stepId, result, dispatchToken) {
    return this.#callTool('stratum_step_done', {
      runId: flowId,
      stepId,
      result,
      // Flag-day universal fencing: tokens are opaque and only non-empty strings
      // are transmitted. The strict TS schema rejects the retired epoch field.
      ...(typeof dispatchToken === 'string' && dispatchToken.length > 0 ? { dispatchToken } : {}),
    });
  }

  async usageReport(runId, receipt) {
    return this.#callTool('stratum_usage_report', { runId, receipt });
  }

  /**
   * Resolve a gate step.
   * @param {string} flowId
   * @param {string} stepId
   * @param {'approve'|'revise'|'kill'} outcome
   * @param {string} rationale
   * @param {'human'|'agent'|'system'} resolvedBy
   * @param {string} [gateToken] - Audit-discovered waiting-gate issuance token to echo
   * @returns {Promise<object>}
   *
   * `rationale` is sent as `note`: the engine keeps it with the decision and, on
   * revise, hands it to the reopened step as `gateNote`. The `gate_resolution`
   * policy event still has no field for it. An engine from before `note` refuses
   * a call that carries the unknown field, so the first remark of a connection
   * asks the engine's own field list. On such an engine the decision goes through
   * without the remark, and a warning says so.
   *
   * GOV-COMPOSE-SEAM-1 step 0 — why `resolvedBy` is accepted but deliberately
   * NOT transmitted (it is used by this repo's own callers):
   *
   *   - `resolvedBy` is a ROLE (`human`/`agent`/`system`), not an identity, and
   *     Compose has no user identity at this call site at all. The engine's
   *     `user_id` populates `resolved_by_user_id`, an audit field that is
   *     supposed to name a person. Passing "human" into it would manufacture
   *     false provenance, which is worse than leaving it absent. Threading a
   *     real identity belongs with roles (Stratum P3 / GOV-ROLES-1).
   *
   * Note also that `gate_resolution` only fires when the run carries a
   * `bundle_id`, i.e. only once a policy bundle is passed at plan time. Until
   * `consume-bundle` lands there is no gate policy event to enrich either way.
   */
  async gateResolve(flowId, stepId, outcome, rationale, resolvedBy = 'human', gateToken) {
    const note = typeof rationale === 'string' && rationale.trim() ? rationale : undefined;
    const sendNote = note !== undefined && await this.#accepts('stratum_gate_resolve', 'note');
    if (note !== undefined && !sendNote) {
      const why = this.#toolFields
        ? 'the installed version takes the decision only. Update Stratum to have remarks reach the worker.'
        : 'it did not say whether it takes remarks.';
      console.warn(`[stratum] The remark on "${stepId}" was not passed on to Stratum: ${why}`);
    }
    return this.#callTool('stratum_gate_resolve', {
      runId: flowId,
      stepId,
      decision: outcome,
      ...(typeof gateToken === 'string' && gateToken.length > 0 ? { gateToken } : {}),
      ...(sendNote ? { note } : {}),
    });
  }

  /** Whether a tool of the connected engine has this field. The engine is asked once per connection. */
  async #accepts(toolName, field) {
    const client = (process.env.NODE_ENV === 'test' && this._testClient) || this.#client;
    try {
      this.#toolFields ??= new Map((await client.listTools()).tools.map(({ name, inputSchema }) => [name, new Set(Object.keys(inputSchema?.properties ?? {}))]));
      return this.#toolFields.get(toolName)?.has(field) ?? false;
    } catch {
      return false; // not remembered: the next call asks again, and the caller warns about this one
    }
  }

  /**
   * Get the full execution trace.
   * @param {string} flowId
   * @returns {Promise<object>}
   */
  async audit(flowId) {
    return this.#callTool('stratum_audit', { runId: flowId });
  }

  /**
   * Validate a spec without executing.
   * @param {string} spec - Inline YAML spec content
   * @returns {Promise<{valid: boolean, errors?: string[]}>}
   */
  async validate(spec) {
    return this.#callTool('stratum_validate', { spec });
  }

  /**
   * Create a named checkpoint.
   * @param {string} flowId
   * @param {string} label
   * @returns {Promise<object>}
   */
  async commit(flowId, label) {
    return this.#callTool('stratum_commit', {
      flow_id: flowId,
      label,
    });
  }

  /**
   * Roll back to a checkpoint.
   * @param {string} flowId
   * @param {string} label
   * @returns {Promise<object>}
   */
  async revert(flowId, label) {
    return this.#callTool('stratum_revert', {
      flow_id: flowId,
      label,
    });
  }

  /**
   * Run an agent (claude/codex) via the Stratum connector tier and stream
   * BuildStreamEvent envelopes back via MCP progress notifications.
   * Subscribe via `onEvent(correlationId, '_agent_run', handler)` BEFORE calling.
   *
   * @param {string} agentType    'claude' | 'codex'
   * @param {string} prompt
   * @param {object} [opts]
   * @param {string}   [opts.correlationId]    Generated if absent.
   * @param {string}   [opts.modelID]          Override model.
   * @param {string[]} [opts.allowedTools]
   * @param {string[]} [opts.disallowedTools]
   * @param {object}   [opts.thinking]
   * @param {string}   [opts.effort]
   * @param {string}   [opts.cwd]
   * @returns {Promise<{text: string}>}
   *
   * NOTE: Schema injection is the caller's responsibility — `runAndNormalize`
   * runs `injectSchema(prompt, schema)` client-side. Forwarding `schema` to
   * the server would cause double-injection (producer also calls
   * inject_schema on its end). Schema is intentionally not forwarded here.
   */
  async agentRun(agentType, prompt, opts = {}) {
    const correlationId = opts.correlationId ?? randomUUID();
    // The AbortSignal stays local; a cancellation ID crosses MCP so the caller
    // waits for remote termination, unlike MCP's immediately rejecting abort.
    return this.#dispatchAgentRun(
      agentType,
      prompt,
      opts,
      { subscribeProgress: true, correlationId },
    );
  }

  /**
   * One-shot agent text call without progress streaming. Used for short Q&A
   * (gate askAgent path) where cockpit visibility is not needed.
   *
   * @param {string} agentType
   * @param {string} prompt
   * @param {object} [opts]
   * @param {string} [opts.cwd]
   * @returns {Promise<string>}
   */
  async runAgentText(agentType, prompt, opts = {}) {
    const toUsageRecords = (value) => {
      const usage = value?.usage;
      if (!usage || typeof usage !== 'object') return [];
      const numeric = [
        usage.tokens, usage.input_tokens, usage.output_tokens,
        usage.cache_read, usage.cache_read_input_tokens,
        usage.cache_creation, usage.cache_creation_input_tokens,
        usage.cost_usd, usage.usd, usage.ms, usage.duration_ms,
      ].some((item) => typeof item === 'number' && Number.isFinite(item) && item !== 0);
      if (!numeric) return [];
      const telemetry = value?.telemetry && typeof value.telemetry === 'object'
        ? value.telemetry
        : {};
      // STRAT-USAGE-SPLIT: connectors report the true input/output detail
      // BESIDE the Budget-shaped usage (same seam as usdSource). Prefer it —
      // the legacy reconstruction below cannot tell input from output and
      // filed the whole aggregate as output for every record ever written.
      const split = value?.split && typeof value.split === 'object' ? value.split : null;
      const input = split?.input ?? usage.input_tokens ?? 0;
      const output = split?.output
        ?? usage.output_tokens
        ?? (typeof usage.tokens === 'number' ? Math.max(0, usage.tokens - input) : 0);
      const record = {
        dispatch_id: value?.dispatchId ?? randomUUID(),
        model: telemetry.model ?? usage.model ?? opts.modelID ?? 'unknown',
        ...(telemetry.effort ?? opts.effort ? { effort: telemetry.effort ?? opts.effort } : {}),
        duration_ms: telemetry.durationMs ?? usage.duration_ms ?? usage.ms ?? 0,
        input_tokens: input,
        output_tokens: output,
        ...(typeof (split?.cacheRead ?? usage.cache_read ?? usage.cache_read_input_tokens) === 'number'
          ? { cache_read: split?.cacheRead ?? usage.cache_read ?? usage.cache_read_input_tokens }
          : {}),
        ...(typeof (split?.cacheCreation ?? usage.cache_creation ?? usage.cache_creation_input_tokens) === 'number'
          ? { cache_creation: split?.cacheCreation ?? usage.cache_creation ?? usage.cache_creation_input_tokens }
          : {}),
      };
      const cost = usage.cost_usd ?? usage.usd;
      // Engine connectors label provenance as `usdSource` (camel, ConnectorUsage);
      // compose-native usage records use `usd_source`. Either is acceptable;
      // an unlabelled usd is still dropped (fail closed).
      // The engine's ledger only admits budget keys inside `usage`, so the
      // connector reports provenance BESIDE it (ConnectorResult.usdSource).
      const rawUsdSource = usage.usd_source ?? value?.usdSource ?? usage.usdSource;
      const usdSource = ['reported', 'estimated'].includes(rawUsdSource)
        ? rawUsdSource
        : null;
      if (typeof cost === 'number' && Number.isFinite(cost) && cost > 0 && usdSource) {
        record.cost_usd = cost;
        record.usd_source = usdSource;
      }
      return [record];
    };

    const reportUsage = async (value) => {
      if (typeof opts.onUsage !== 'function') return;
      try {
        await opts.onUsage(toUsageRecords(value));
      } catch (error) {
        if (opts.routingCalls && routingIntegrityError(error)) throw error;
        console.warn(`[stratum-agent] onUsage hook failed: ${error?.message ?? error}`);
      }
    };

    let result;
    try {
      result = await this.#dispatchAgentRun(
        agentType,
        prompt,
        opts,
        { subscribeProgress: false },
      );
    } catch (error) {
      if (error?.usage) await reportUsage(error);
      throw error;
    }
    await reportUsage(result);
    return result?.text ?? '';
  }

  /**
   * Cancel a background runId or a foreground cancellationId. A successful
   * acknowledgement means connector cleanup has finished.
   *
   * @param {string} runId
   * @returns {Promise<object>}
   */
  async cancelAgentRun(runId) {
    return this.#callTool('stratum_cancel_agent_run', { runId });
  }

  /**
   * Cancel a running FOREGROUND flow by flow id (stratum >= 0.5.0). Settles the run and
   * sweeps the agent groups stratum spawned for it. Resolves on success (including an
   * already-terminal run); throws a StratumError on an incomplete sweep or a refusal.
   */
  async flowCancel(runId) {
    try {
      return await this.#callTool('stratum_flow_cancel', { runId });
    } catch (error) {
      const data = (error && typeof error.data === 'object' && error.data) || {};
      if (error?.code === 'CANCELLATION_UNCONFIRMED' || error?.code === 'CANCELLATION_TEARDOWN_TIMEOUT') {
        const wrapped = new StratumError(error.code, error.message, '');
        wrapped.status = data.status ?? null;
        wrapped.flowSettled = data.flowSettled === true;
        wrapped.reason = data.reason ?? null;
        wrapped.holderPid = data.holderPid ?? null;
        wrapped.agents = data.agents ?? null;
        if (error.rpcCode !== undefined) wrapped.rpcCode = error.rpcCode;
        throw wrapped;
      }
      if (isUnknownFlowError(error)) {
        const missing = new StratumError('FLOW_NOT_FOUND', `Stratum has no run ${runId}: ${error.message}`, '');
        missing.status = null; missing.flowSettled = false; missing.reason = 'flow_not_found';
        missing.holderPid = null; missing.agents = null;
        throw missing;
      }
      // C38: NORMALISE, never rethrow. A dead server, a broken pipe or an undeclared engine
      // error must still land in abortBuild's outcome table, and a refusal sweeps nothing —
      // so flowSettled is false and the counters are zero, which is the literal truth.
      throw asTransportRefusal(error);
    }
  }
}

/** The all-zero agent-sweep counters used whenever a refusal swept nothing. */
const ZERO_AGENTS = Object.freeze({
  signalled: 0, reaped: 0, gone: 0, unreachable: 0,
  alreadySettled: 0, unresolved: 0, unsettled: 0, unreaped: 0,
});

/** The one shape every unclassifiable cancel failure takes. Exported because abortBuild wraps
 *  its own connect() in it: connect happens OUTSIDE flowCancel, so a spawn or handshake failure
 *  would otherwise bypass the table entirely (C38). */
export function asTransportRefusal(error) {
  const refusal = new StratumError('CANCELLATION_UNCONFIRMED',
    `Stratum cancel could not be attempted: ${error?.message ?? String(error)}`, '');
  refusal.status = null; refusal.flowSettled = false; refusal.reason = 'transport';
  refusal.holderPid = null; refusal.agents = ZERO_AGENTS;
  return refusal;
}

/** An unknown run id has NO structured envelope on the MCP surface — the SDK wraps the raw
 *  ENOENT as a generic InternalError with no `data` at all. Both halves are required: `data`
 *  absent AND an ENOENT-shaped message. Over-matching here turns a LIVE build into "nothing to
 *  cancel", which is the one misclassification on this surface that loses work. */
export function isUnknownFlowError(error) {
  if (!error || error.data !== undefined) return false;
  if (typeof error.code === 'string') return false;   // a coded failure is never this path
  return /ENOENT|no such run|not found/i.test(String(error.message ?? ''));
}

function failureUsage(error) {
  const u = error.usage;
  return { ...u,
    ...(error.telemetry?.model ? { model: error.telemetry.model } : {}),
    ...(error.split ? { input_tokens: error.split.input, output_tokens: error.split.output,
      cache_read_input_tokens: error.split.cacheRead ?? 0, cache_creation_input_tokens: error.split.cacheCreation ?? 0 } : {}),
    ...(u.usd !== undefined ? { cost_usd: u.usd } : {}),
    ...(u.ms !== undefined ? { duration_ms: u.ms } : {}),
    ...(error.usdSource ? { usd_source: error.usdSource } : {}),
  };
}

async function abortable(operation, signal) {
  if (!signal) return operation;
  let abort;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      abort = () => reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    })]);
  } finally { signal.removeEventListener('abort', abort); }
}

async function cancellationDeadline(operation, ms, label) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new StratumError('CANCELLATION_TEARDOWN_TIMEOUT', `${label} did not settle after ${ms}ms`, '')), ms);
    })]);
  } finally { clearTimeout(timer); }
}
