// lib/gsd.js
//
// COMP-GSD-2 T6: runGsd lifecycle entry — `compose gsd <featureCode>`.
//
// Self-contained status loop. Does NOT modify lib/build.js. Reuses primitives:
//   - StratumMcpClient (lib/stratum-mcp-client.js) for plan/stepDone/runAgentText
//   - runConsumerIssuance (lib/build.js) for TS consumer fanout work
//   - validateBoundaryMap (lib/boundary-map.js) for precondition check
//   - enrichTaskGraph (lib/gsd-decompose-enrich.js) for decompose validation
//   - buildTaskDescription (lib/gsd-prompt.js) for description repair fallback
//   - gsd-blackboard.writeAll for post-step finalization
//
// V1 limitation: runtime task-to-task handoff is not implemented; tasks see
// only spec-level upstream context (Boundary Map declarations) per blueprint.

import { routingCallOptions, routingCallsTerminated, routingArtifactsFor, callsForRouting, installRoutingCalls, recoverRoutingEvidence, routingIntegrityError } from './routing-runtime.js';
import { captureRoutingGate, prepareRoutingGate, acknowledgeRoutingGate } from './routing-gates.js';
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, rmSync, statSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitText } from './git-process.js';
import { createHash, randomUUID } from 'node:crypto';
import { withBuildIdentity, selectBuildIdentity, withProtection } from './build-identity.js';
import { guardFlowCommands } from './build-work/commands.js';
import { requireDevinAllowed } from './devin-switch.js';
import { bindWork, finishWork, openBuildWork, privateChanges } from './build-work/runtime.js';
import { integrateBuild } from './build-work/finish.js';
import { owedSteps } from './build-work/owed.js';
import { leaveItemOpen } from './build-work/complete.js';
import { settleEarlier } from './build-work/earlier.js';
import { commandsLeft, engineAuditOf } from './build-work/engine-audit.js';
import { keepAttempt } from './build-work/held.js';
import { projectTaskResults, recoverTaskResults, requireNoCommittedResults, setEarlierResultsAside } from './build-work/guided.js';
import YAML from 'yaml';

import { canonicalRoutingJson, routingDigest, routingRefuse } from './model-router.js';
import { createContinuationIntent, pendingRoutingPlans } from './routing-ledger.js';
import { readRoutingSnapshot } from './flow-state.js';
import { resolveConsumerProfile } from './pipeline-profiles.js';
import { StratumMcpClient } from './stratum-mcp-client.js';
import { resolveStratumMcpConnection } from './stratum-engine.js';
import { validateBoundaryMap } from './boundary-map.js';
import { enrichTaskGraph } from './gsd-decompose-enrich.js';
import { buildTaskDescription } from './gsd-prompt.js';
import { writeAll, validate as validateTaskResult, read as readBlackboard } from './gsd-blackboard.js';
import { LIMIT_REACHED, limitWatch } from './build-limit.js';
import { executeShipStep, toPhaseResultOutput, runConsumerIssuance, ConsumerStuckError, filesOwnedConflict, toEngineUsage, reportUsageReceipts, loadPipelineProfiles, preflightPipelineProfiles, admitConsumerWave, publishConsumerCheckpoint, evaluateConfiguredGate, reportWaveEvidence, waveProfilesEnabled, routingOptionsFor, planWithRouting, folderOfWaitingPlan, resumeRouting, sealRoutingEpochs, admitOrdinaryRoute, prepareRoutingIssuance, launchRoutingIssuance, reportRoutingStep, routingEvent, closeBrokenOffRun, closeUnfinishedRuns } from './build.js';
import {
  ConsumerFanoutArtifacts,
  ConsumerMergeDecisionError,
  isConsumerDescriptor,
} from './consumer-fanout.js';
import { handWorkNotes, mergeOutputs } from './wave-hand-work.js';
import { GsdStuckDetector, DEFAULT_THRESHOLDS } from './gsd-stuck.js';
import { readGsdBudgetConfig, buildBudgetBlock, injectBudget, composeBudgetDiagnostic, budgetStateFromLedger } from './gsd-budget.js';
import { recordGsdUsage, checkGsdCumulativeBudget } from './budget-ledger.js';
import { sumText, unknownCalls, unknownLimitText } from './unknown-usage.js';
// COMP-GSD-6: continuous run-state checkpoint + canonical pid-liveness probe.
// pidAlive is canonical in gsd-state.js (EPERM=alive) and imported one-way here.
import { writeGsdState, readGsdState, gsdStatePath, pidAlive, clearGsdHaltArtifacts } from './gsd-state.js';
import { uncommittedFiles } from './build-changes.js';
import { stampDriver } from './build-stop.js';
import { flowTag } from './build-cancel.js';
import { withBuildClaim } from './build-start-claim.js';
import { refuseOnReleaseHold } from './release-hold.js';
import { refuseOnUnreadableRecord } from './unreadable-start.js';
import { refuseNotHere } from './item-place.js';
import { readProjectConfig, requireReadableRules, settingOrStrict } from './project-rules.js';
import { generateGsdMilestoneReport } from './gsd-milestone-report.js';
import { readHeadlessConfig } from './gsd-headless-config.js';
import { appendGsdEvent, clearGsdEvents } from './gsd-events.js';
import { resolveFeaturesPath, resolveContextPath } from './project-paths.js';
import { readDocument } from './key-files.js';
import { telemetryField } from './runner-facts.js';
import { keepRun, refusedAtWork } from './unfinished-runs.js';
import { replaceFile } from './replace-file.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = resolve(__dirname, '..');

// Without --dir pnpm takes the scripts of the next package.json above, which can belong to somebody else.
const DEFAULT_GATE_COMMANDS = ['pnpm --dir=. lint', 'pnpm --dir=. build', 'pnpm --dir=. test'];
// COMP-PAR-MERGE-QUEUE: the fast per-task pre-merge gate (lint + build, no full
// test suite). Enforced in each task's worktree before its diff merges; the full
// `pnpm test` runs once at ship_gsd. Single-sourced into both the enforced gate
// (execute.pre_merge_verify) and the instructed gate (task descriptions).
const DEFAULT_FAST_GATE = ['pnpm --dir=. lint', 'pnpm --dir=. build'];

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

/** The workflow a GSD run follows: the project's own copy, else the bundled one. */
export function gsdSpecPath(cwd) {
  const localPath = join(cwd, 'pipelines', 'gsd.stratum.yaml');
  return existsSync(localPath) ? localPath : join(PACKAGE_ROOT, 'pipelines', 'gsd.stratum.yaml');
}

// ---------- Public API ----------

export async function runGsd(featureCode, opts = {}) {
  if (!featureCode || typeof featureCode !== 'string') {
    throw new Error('runGsd: featureCode required');
  }
  requireReadableRules(opts.cwd ?? process.cwd());
  // One start per feature, a build or a bug fix of the same code included. run.lock below stays: older versions know only that one.
  return withBuildIdentity(() => withBuildClaim(opts.cwd ?? process.cwd(), featureCode, 'gsd', async () => {
    refuseOnUnreadableRecord(opts.cwd ?? process.cwd(), featureCode);
    refuseNotHere(opts.cwd ?? process.cwd(), featureCode);
    if (!opts.resume) refuseOnReleaseHold(opts.cwd ?? process.cwd(), featureCode);
    await settleEarlier({ project: opts.cwd ?? process.cwd(), code: featureCode, fresh: !opts.resume, resume: opts.resume,
      flowId: opts.resume ? readGsdState(opts.cwd ?? process.cwd(), featureCode)?.flowId : null });
    return withProtection(featureCode, await runClaimedGsd(featureCode, opts));
  }, opts.startRequest));
}

async function runClaimedGsd(featureCode, opts) {
  const cwd = opts.cwd ?? process.cwd();

  // COMP-GSD-6: a FRESH (non-resume) run must not inherit a prior run's
  // state.json. Clear it up front so that if a precondition below throws BEFORE
  // the planning checkpoint, NO running state remains → the headless supervisor
  // (and `query`) read 'absent' → fatal-by-absence, never a stale 'complete'
  // success. A resume keeps the old state.json (the crash-bridge may need it).
  if (!opts.resume) {
    try { rmSync(gsdStatePath(cwd, featureCode), { force: true }); } catch { /* ignore */ }
  }

  // 1. Validate preconditions: blueprint exists + Boundary Map ok
  const blueprintPath = join(resolveFeaturesPath(cwd), featureCode, 'blueprint.md');
  if (!existsSync(blueprintPath)) {
    throw new Error(
      `runGsd: blueprint missing at ${blueprintPath}. ` +
        `Run \`compose build ${featureCode}\` to generate it, or author it by hand.`,
    );
  }
  const blueprintText = readDocument(blueprintPath);
  const bmResult = validateBoundaryMap({
    blueprintText,
    blueprintPath,
    repoRoot: cwd,
  });
  if (!bmResult.ok) {
    const summary = bmResult.violations
      .slice(0, 5)
      .map((v) => `${v.kind}: ${v.message}`)
      .join('\n  - ');
    throw new Error(
      `runGsd: Boundary Map invalid in ${blueprintPath}:\n  - ${summary}`,
    );
  }

  // 2. COMP-GSD-5 resume branch — runs BEFORE the dirty-tree check so a
  // pid/mode-guard failure (the more specific precondition) is reported first.
  // --resume reads pause.json, guards on ownership (no live pid) +
  // mode==='gsd' (mirrors `compose fix --resume`), and seeds a precomputed task
  // graph = decomposedTasks MINUS completedTaskIds so the execute step
  // re-dispatches only the unfinished work. Completed results already live in
  // the blackboard. resumeTaskGraph (when set) makes runOneStep skip the
  // decompose agent entirely → stable task IDs, no re-decompose.
  // COMP-GSD-4: read+guard the resume graph here for guard-ordering, but DEFER
  // the atomic pause.lock claim (claim:false) — runGsd claims inside its try so
  // the finally always releases it (no strand on re-halt/refusal/throw).
  let resumeTaskGraph = null;
  let resumeDetails = null;
  if (opts.resume) {
    resumeTaskGraph = loadResumeTaskGraph(cwd, featureCode, { claim: false });
  }

  // Use the same Git inventory as ship, including staged drafts and
  // excluding Compose's runtime records from previous runs.
  if (!opts.allowDirtyWorkspace) {
    const dirty = uncommittedFiles(cwd);
    if (!dirty && existsSync(join(cwd, '.git'))) throw new Error('Cannot check the project for uncommitted work. Check Git and try again.');
    if (dirty?.length) {
      throw new Error(
        `GSD needs a clean working tree. Commit or stash your changes and try again. ` +
        `Changed files: ${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? `, +${dirty.length - 5} more` : ''}.`,
      );
    }
  }

  // 4. Resolve gateCommands. loadProjectConfig() does not merge defaults, so
  // explicit fallback here.
  let gateCommands = resolveGateCommands(cwd, opts.gateCommands);
  // COMP-PAR-MERGE-QUEUE: the fast per-task pre-merge gate (lint+build).
  let preMergeGate = resolvePreMergeGate(cwd, opts.preMergeGate);

  // 4. Load pipeline spec
  const specPath = gsdSpecPath(cwd);
  // 4a. COMP-GSD-4: inject the stratum flow budget block from `gsd.budget.*`.
  // injectBudget is IDENTITY when nothing is configured, so an un-budgeted gsd
  // run (and plain `compose build`) is byte-identical.
  const budgetCfg = readGsdBudgetConfig(cwd);
  const specYaml = guardFlowCommands(injectBudget(readFileSync(specPath, 'utf-8'), budgetCfg));
  const localSpec = YAML.parse(specYaml);
  const localSpecDigest = sha256(JSON.stringify(localSpec));
  const originalProfiles = loadPipelineProfiles(specPath);
  await requireDevinAllowed({ spec: localSpec, profiles: originalProfiles }, { cwd, devin: opts.devinSwitch });
  // COMP-MODEL-ROUTE: GSD is an ordinary run path too, so it reads the same
  // .compose/compose.json#routing.mode the Build path does. Raw read, matching
  // resolveGateCommands below (loadProjectConfig does not merge defaults).
  const gsdProjectConfig = readProjectConfig(cwd) ?? {};
  const routeOptions = opts.resume ? { mode: 'off' } : routingOptionsFor(originalProfiles, opts, gsdProjectConfig);
  const profileCheck = preflightPipelineProfiles(originalProfiles, localSpec, specPath, undefined, routeOptions);
  if (routeOptions.mode === 'shadow') assertGsdRoutingBaseline(localSpec, profileCheck);
  const pipelineProfiles = profileCheck.normalized;
  const profileDigest = waveProfilesEnabled(pipelineProfiles) ? profileCheck.profilesDigest : undefined;

  // 4a. COMP-GSD-4: cumulative cross-session ceiling pre-check (tokens/cost).
  // Refuse to start/resume a run that has already spent its lifetime budget —
  // re-dispatching would immediately re-trip. Runs before the try, so no
  // pause.lock is held yet (the claim is the first statement inside the try).
  const cumulative = buildBudgetBlock(budgetCfg).cumulative;
  if (cumulative) {
    const chk = checkGsdCumulativeBudget(join(cwd, '.compose'), featureCode, cumulative);
    if (chk.exceeded) {
      writeCumulativeRefusal(cwd, featureCode, chk, cumulative);
      return { status: 'budget', flowId: null, axis: 'cumulative', reason: chk.reason };
    }
    const gap = unknownLimitText(chk.usage, { cost: cumulative.maxTotalCostUsd != null, tokens: cumulative.maxTotalTokens != null });
    if (gap) console.warn(`[gsd] From earlier runs of ${featureCode}: ${gap}`);
  }

  // The limit a person set for this feature (all its work, not only GSD). Refused here: no pause, no plan, nothing starts.
  const reasonToHold = limitWatch(cwd, featureCode, (text) => console.warn(`[budget] ${text}`));
  const held = reasonToHold();
  if (held) {
    writeLimitRefusal(cwd, featureCode, held);
    return { status: 'budget', flowId: null, axis: 'limit', reason: held };
  }

  // 4b. COMP-GSD-5 stuck detector — thresholds from .compose/compose.json
  // `gsd.stuck.*` with documented defaults. ONLY gsd passes this into the
  // TS consumer runner, so build mode remains unaffected.
  const stuckDetector = buildStuckDetector(cwd);

  // 5. Connect Stratum + plan (only after preconditions pass)
  const stratum = opts.stratum ?? new StratumMcpClient();
  const ownsStratum = !opts.stratum;
  let work;
  // COMP-GSD-4: ownership flag — release the resume lock in finally ONLY if THIS
  // process successfully claimed it (set below). Prevents (a) a non-resume run
  // from clobbering a concurrent resume's valid claim and (b) a claim-race loser
  // (EEXIST) from deleting the winner's lock on its way out.
  let lockClaimed = false;
  let runLockClaimed = false;
  // COMP-GSD-6: the in-memory run-state, threaded through stepCtx and flushed to
  // state.json. Declared here so the catch/finally can read it.
  let routingPrimaryError;
  let stepCtx = null;
  // COMP-GSD-6-WATCHDOG: independent wall-clock heartbeat timer (see below).
  // Declared here so the finally can always clear it.
  let heartbeatTimer = null;
  try {
    // COMP-GSD-6: claim the live-run lock BEFORE any stratum side effect, so two
    // fresh `compose gsd <same-feature>` runs can't race the results dir. Takes
    // over a stale lock (dead owner) and refuses a live one.
    claimRunLock(cwd, featureCode);
    runLockClaimed = true;

    // COMP-GSD-4: claim the resume lock HERE (first statement in the try) so the
    // finally releases it on EVERY exit — budget/stuck re-halt, throw, or clean
    // finish. loadResumeTaskGraph above already read+guarded (claim:false).
    if (opts.resume) {
      claimResumeLock(cwd, featureCode); // throws EEXIST → finally sees lockClaimed=false
      lockClaimed = true;
    }

    const details = opts.resume ? loadResumeTaskGraph(cwd, featureCode, { claim: false, details: 'identity' }) : null;
    if (!opts.resume) requireNoCommittedResults(cwd, featureCode);
    const buildId = randomUUID();
    selectBuildIdentity(buildId);
    work = await openBuildWork({ project: cwd, target: cwd, code: featureCode, mode: 'gsd', buildId,
      flowId: details?.previousRunId, planFolder: folderOfWaitingPlan({ cwd, featureCode }), fresh: !opts.resume, featureDir: dirname(blueprintPath),
      contextDir: resolveContextPath(cwd), signal: opts.signal });
    if (ownsStratum) await stratum.connect(resolveStratumMcpConnection(cwd));
    await closeUnfinishedRuns(stratum, join(cwd, '.compose', 'data'), { featureCode });
    const receiptsMode = typeof stratum.hasTool === 'function' && await stratum.hasTool('stratum_usage_report');
    let priorRouting = null;
    let continuation = null;
    if (opts.resume) {
      if (canonicalRoutingJson(details.graph) !== canonicalRoutingJson(resumeTaskGraph)) routingRefuse('ROUTING_CONTINUATION_AMBIGUOUS', 'Resume graph changed while acquiring locks');
      if (details.previousRunId) priorRouting = await resumeRouting({ runId: details.previousRunId, cwd, targetCwd: work.cwd,
        artifactRoot: opts.consumerArtifactsRoot, localSpec, profiles: originalProfiles, stratum, featureCode });
      if (!priorRouting && pendingRoutingPlans({ cwd, featureCode }).some(p => !details.previousRunId || p.binding?.runId === details.previousRunId)) {
        routingRefuse('ROUTING_BINDING_MISSING', 'Continuation lost its recorded run identity');
      }
      if (priorRouting) {
        recoverTaskResults(work, resumeTaskGraph.tasks); // the run may have died between the merge of a task and its answer
        resumeDetails = loadResumeTaskGraph(cwd, featureCode, { claim: false, details: true });
        resumeTaskGraph = resumeDetails.graph;
        gateCommands = priorRouting.start.originalInput.gateCommands;
        preMergeGate = priorRouting.start.originalInput.pre_merge_gate;
        assertGsdRoutingBaseline(localSpec, profileCheck);
        sealRoutingEpochs(priorRouting);
        continuation = createContinuationIntent({ start: priorRouting.start, oldBinding: priorRouting.binding, resumeDetails,
          priorJournal: { routing: priorRouting.artifacts.exportRoutingJournal() }, snapshot: readRoutingSnapshot(details.previousRunId) });
        priorRouting.artifacts.recordRoutingRecord(continuation);
      }
    }

    // COMP-GSD-6: pre-plan "planning" checkpoint. A crash during plan/decompose
    // now leaves a dead-pid state.json — the failed-vs-fatal boundary. A throw
    // BEFORE this point (preconditions) leaves no running state → fatal by
    // absence; a throw AFTER → the catch converts it to status:"failed".
    // On resume, seed the planning checkpoint from the (in-memory) resume graph
    // so that if THIS resume re-crashes before its decompose step repopulates
    // state.json, the crash-bridge still has a task graph to recover from
    // (otherwise the fresh empty checkpoint would clobber the prior good data).
    const resumeTasks = opts.resume ? (priorRouting ? resumeDetails.originalGraph.tasks : resumeTaskGraph?.tasks ?? []).map((t) => ({ ...t })) : [];
    if (!opts.resume) setEarlierResultsAside(cwd, featureCode); // from here on the records of the project are those of this run
    const initialState = {
      feature: featureCode,
      flowId: details?.previousRunId ?? null,
      pid: process.pid,
      mode: 'gsd',
      phase: 'planning',
      status: 'running',
      startedAt: new Date().toISOString(),
      headless: !!opts.headless,
      attempt: opts.attempt ?? 1,
      resumeReady: opts.resume && resumeTasks.length > 0,
      decomposedTasks: resumeTasks,
      completedTaskIds: collectCompletedTaskIds(cwd, featureCode),
    };
    stampDriver(initialState); // the start moment beside the number: the watchdog ends only a proven run

    // A resume can reach ship without another merge. The copy holds only this
    // build's work, so its own Git names the files of the earlier rounds.
    // Task approvals cover the tasks. Delivery still requires the saved revision's own test result.
    const mergeFacts = () => ({ tracksRecord: false, itemId: null, description: 'Apply the approved guided build', preMergeGate });
    stepCtx = {
      mergeFacts,
      // A guided run has no health score. Its steps behind the save are owed like those of any run.
      owedFacts: async () => {
        const steps = (typeof stratum.audit === 'function' && await engineAuditOf(stratum, stepCtx.flowId))?.steps ?? {};
        return owedSteps({ spec: localSpec, saveId: 'ship_gsd', done: Object.keys(steps).filter(id => ['succeeded', 'skipped'].includes(steps[id]?.status)),
          settings: settingOrStrict(join(cwd, '.compose', 'data'), saved => saved, {}), profiles: pipelineProfiles });
      },
      stratum, cwd, work, featureCode, blueprintText, gateCommands, preMergeGate,
      waitSignal: opts.signal, // ends a wait for a test slot
      recordCompletionEvidence: evidence => { stepCtx.completionEvidence = { ...stepCtx.completionEvidence, ...evidence }; },
      receiptsMode,
      localSpec, localSpecDigest, pipelineProfiles, profileDigest,
      consumerArtifactsRoot: opts.consumerArtifactsRoot,
      filesChanged: opts.resume ? privateChanges(work) : [],
      stuckDetector,
      // D2(a): per-ITEM wall-clock ceiling from gsd.budget.per_task_ms, enforced
      // compose-side in runConsumerIssuance (the engine can't bound N items).
      perItemTimeoutMs: budgetCfg.per_task_ms ?? null,
      limits: {
        cost: budgetCfg.usd != null || cumulative?.maxTotalCostUsd != null,
        tokens: budgetCfg.max_tokens != null || cumulative?.maxTotalTokens != null,
      },
      resumeTaskGraph,
      stuck: null, // set by runOneStep on a stuck verdict
      runState: initialState, // COMP-GSD-6: flushState merges into this
      // COMP-GSD-7-EVENTLOG: tasks already completed at run start (a resume
      // preloads them) are seeded as already-emitted so the appended log never
      // re-fires task_completed for prior-session completions.
      emittedCompletions: new Set(initialState.completedTaskIds),
      // COMP-GSD-7-EVENTLOG: phases already announced (dedupe — runState.phase is
      // set to 'execute' before the merge checkpoint, so it can't gate emission).
      emittedPhases: new Set(),
    };
    flushState(stepCtx, {}); // write the planning checkpoint

    // COMP-GSD-7-EVENTLOG: at the planning checkpoint — AFTER preconditions
    // passed (so a failed fresh invocation never wipes a prior run's history) —
    // a fresh run truncates the event log and clears stale halt artifacts so the
    // timeline reflects only this run; a resume appends to the existing log.
    if (!opts.resume) {
      clearGsdEvents(cwd, featureCode);
      clearGsdHaltArtifacts(cwd, featureCode);
    }
    appendGsdEvent(cwd, featureCode, 'run_started', {
      mode: opts.resume ? 'resume' : 'fresh',
      attempt: opts.attempt ?? 1,
    });

    // COMP-GSD-6-WATCHDOG: an INDEPENDENT wall-clock heartbeat. The existing
    // heartbeat only advances on agent push-events (onHeartbeat below), so a
    // quiet-but-healthy task would look stale. This timer restamps state.json's
    // heartbeat on a fixed cadence whenever the event loop is still turning — so
    // a stale heartbeat genuinely means the loop is WEDGED (or the process dead),
    // which is what the headless watchdog keys its hung-kill on. .unref() so it
    // never holds the process open; cleared in finally. Same empty-patch restamp
    // onHeartbeat uses, so it's behavior-compatible.
    //
    // Gated to SUPERVISED children only (GSD_HEADLESS_ATTEMPT, set by the
    // supervisor's spawner) — the supervisor is the sole watcher, so an
    // interactive `compose gsd` stays byte-identical (no extra state.json writes).
    if (process.env.GSD_HEADLESS_ATTEMPT != null) {
      const hbMs = readHeadlessConfig(cwd).watchdogHeartbeatMs;
      heartbeatTimer = setInterval(() => {
        try { if (stepCtx?.runState) flushState(stepCtx, {}); } catch { /* best-effort */ }
      }, hbMs);
      heartbeatTimer.unref?.();
    }

    const planned = await planWithRouting({ stratum, specYaml, flowName: 'gsd', input: {
      featureCode, gateCommands, pre_merge_gate: preMergeGate,
    }, cwd, featureCode, profiles: originalProfiles, options: routeOptions, artifactRoot: opts.consumerArtifactsRoot,
      continuation, priorRouting, targetCwd: work.cwd, learnHome: resolve(cwd) });
    let response = planned.response;
    stepCtx.routing = planned.routing;
    if (planned.routing) {
      stepCtx.consumerArtifacts = planned.routing.artifacts;
      stepCtx.artifacts = planned.routing.artifacts;
    }
    const flowId = response.runId;
    bindWork(work, flowId, buildId);
    stepCtx.flowId = flowId;
    installRoutingCalls(stepCtx);
    await recoverRoutingEvidence(stepCtx);
    if (waveProfilesEnabled(pipelineProfiles) && !stepCtx.consumerArtifacts) {
      stepCtx.consumerArtifacts = new ConsumerFanoutArtifacts({ runId: flowId, targetCwd: work.cwd, artifactRoot: opts.consumerArtifactsRoot,
        revisionDigest: response.revisionDigest, specDigest: localSpecDigest, profilesDigest: profileDigest });
      stepCtx.artifacts = stepCtx.consumerArtifacts;
    }
    flushState(stepCtx, { flowId, phase: 'decompose', ...(priorRouting ? { decomposedTasks: resumeTaskGraph.tasks } : {}) });
    emitPhaseOnce(stepCtx, 'decompose'); // COMP-GSD-7-EVENTLOG

    // 5. TS status loop. `stuck` is a Compose-side terminal and
    // `budget_exhausted` is the Stratum flow-budget terminal.
    while (
      response.status !== 'completed' &&
      response.status !== 'failed' &&
      response.status !== 'stuck' &&
      response.status !== 'waiting_gate' &&
      response.status !== 'budget_exhausted' &&
      response.status !== LIMIT_REACHED &&
      !(stepCtx.routing && response.status === 'cancelled')
    ) {
      const reason = response.status === 'ready' ? reasonToHold() : null;
      response = reason ? { ...response, status: LIMIT_REACHED, runId: flowId, reason } : await runOneStep(response, stepCtx);
    }

    await recoverRoutingEvidence(stepCtx);
    if (stepCtx.routing && response.status === 'cancelled') {
      flushState(stepCtx, { status: 'failed', reason: 'cancelled' });
      return { status: 'cancelled', flowId };
    }
    if (response.status === 'waiting_gate') {
      flushState(stepCtx, { status: 'waiting_gate', gateToken: response.gateToken, reason: response.reason });
      return response;
    }

    if (response.status === 'stuck') {
      // Artifacts (stuck.md/json + pause.json) were written by runOneStep.
      // COMP-GSD-7-EVENTLOG: flush any completions that finished before the stuck
      // verdict (the stuck path returns early, before the execute-merge delta),
      // then record the pause.
      emitCompletionDeltas(stepCtx);
      appendGsdEvent(cwd, featureCode, 'paused', { pauseKind: 'stuck', taskId: stepCtx.stuck?.taskId ?? null });
      flushState(stepCtx, { status: 'stuck' }); // COMP-GSD-6 terminal checkpoint
      return {
        status: 'stuck',
        flowId,
        stuckTaskId: stepCtx.stuck?.taskId ?? null,
        signal: stepCtx.stuck?.signal ?? null,
      };
    }

    if (response.status === LIMIT_REACHED) return haltAtLimit(stepCtx, response);

    if (response.status === 'budget_exhausted') {
      // COMP-GSD-4: the stratum flow budget tripped. The flow already
      // cascade-cancelled in-flight siblings. Persist budget.{md,json} +
      // pause.json (kind:budget) for --resume, record cumulative usage, and
      // return a terminal `budget` envelope. pause.lock is released by finally.
      // D2(c): derive Compose's budget diagnostic from the TS ledger.
      const budgetState = budgetStateFromLedger(response.ledger, stepCtx.unknownUsage) ?? {};
      writeBudgetArtifacts(stepCtx, response, budgetState);
      recordGsdUsageFromState(cwd, featureCode, budgetState, stepCtx.recordedUsage);
      const axis = composeBudgetDiagnostic(budgetState, { feature: featureCode }).json.axis;
      // COMP-GSD-7-EVENTLOG: flush pre-halt completions, then record the pause.
      emitCompletionDeltas(stepCtx);
      appendGsdEvent(cwd, featureCode, 'paused', { pauseKind: 'budget', axis });
      flushState(stepCtx, { status: 'budget' }); // COMP-GSD-6 terminal checkpoint
      return { status: 'budget', flowId, axis, consumed: budgetState.consumed ?? {}, caps: budgetState.caps ?? {} };
    }

    // 6. Post-step blackboard finalization — read each task's TaskResult JSON
    // and write the consolidated blackboard.
    const blackboard = collectBlackboard(cwd, featureCode);
    if (Object.keys(blackboard).length > 0) {
      await writeAll(featureCode, blackboard, { cwd });
    }

    // 6b. COMP-GSD-5: a clean (non-stuck) finish clears any pause.json — the
    // resume completed, or a fresh run superseded a stale pause.
    if (response.status === 'complete' || response.status === 'completed') {
      if (stepCtx.shipProblem) throw new Error(stepCtx.shipProblem); // the flow went on, but nothing was saved to merge
      // The end of the flow does not prove the end of its commands. One that still writes must not meet a merge.
      const commandHold = typeof stratum.audit === 'function' && commandsLeft(await engineAuditOf(stratum, flowId));
      if (commandHold) keepRun(join(cwd, '.compose', 'data'), { flowId, featureCode }, { stopped: true });
      const delivery = await integrateBuild(work, { commandHold, signal: opts.signal, ready: stepCtx.mergeFacts() });
      if (delivery) flushState(stepCtx, { deliveredCommit: delivery.commit });
      // COMP-GSD-4: record this run's cumulative usage (best-effort; no-op when
      // the terminal envelope carries no budget accounting, e.g. un-budgeted
      // runs). D2(c): the TS engine returns `ledger`, not `budget_state`.
      const terminalBudgetState = response.budget_state ?? budgetStateFromLedger(response.ledger, stepCtx.unknownUsage);
      recordGsdUsageFromState(cwd, featureCode, terminalBudgetState, stepCtx.recordedUsage);
      clearPauseFile(cwd, featureCode);
      // COMP-GSD-7: on a clean complete, budget.json is NOT written (only halts
      // write it). Persist a budget-final.json snapshot so the milestone report
      // (auto + retroactive `gsd report`) has actuals-vs-caps. No-op when the
      // envelope carries no budget accounting (un-budgeted run). Best-effort:
      // this is a derived report input — a write failure must NEVER demote a
      // successful run to 'failed' via the outer catch.
      if (terminalBudgetState) {
        try {
          writeBudgetFinalSnapshot(stepCtx, terminalBudgetState);
        } catch (err) {
          console.warn(`[gsd] budget-final snapshot failed: ${err.message}`);
        }
      }
    }

    // COMP-GSD-6: terminal state.json flush. Only 'complete' is a success; any
    // other terminal here (e.g. stratum 'killed') maps to 'failed' so we stay
    // within the closed status vocabulary the contract + supervisor share.
    // COMP-GSD-7: stamp completedAt so retroactive reports can recover wall-clock.
    const terminalStatus = ['complete', 'completed'].includes(response.status) ? 'complete' : 'failed';
    if (terminalStatus === 'complete') {
      try { stepCtx.consumerArtifacts?.cleanupWorktrees('guided build complete', { approvedOnly: true, completed: true }); }
      catch (error) { console.warn(`[gsd] Check retained worktrees: ${error.message}`); }
      emitCompletionDeltas(stepCtx);
      appendGsdEvent(cwd, featureCode, 'completed', work.delivery ? { commit: work.delivery.commit } : {});
    } else {
      appendGsdEvent(cwd, featureCode, 'failed', { reason: response.status ?? 'unknown' });
    }
    flushState(stepCtx, { status: terminalStatus, phase: 'done', completedAt: new Date().toISOString() });
    if (terminalStatus === 'complete') {
      writeMilestoneReport(cwd, featureCode);
      if (work.delivery) leaveItemOpen(work);
    }

    // Return the normalized closed-vocabulary status (not the raw stratum status)
    // so the CLI/callers don't mistake a 'killed' terminal for success.
    return {
      status: terminalStatus,
      flowId,
      blackboardEntries: Object.keys(blackboard).length,
    };
  } catch (failure) {
    const err = refusedAtWork(failure);
    if (err !== failure) keepRun(join(cwd, '.compose', 'data'), { flowId: stepCtx?.flowId, featureCode }, { stopped: true });
    routingPrimaryError = err;
    keepAttempt(work, err);
    // COMP-GSD-6: an orderly throw AFTER the planning checkpoint becomes a
    // terminal status:"failed" so the supervisor treats it as non-recoverable
    // (vs a hard crash → status stays "running" + dead pid → reader-derived
    // "crashed"). Guard on a persisted running state so pre-checkpoint throws
    // (which left no running state) stay fatal-by-absence, not "failed".
    if (stepCtx?.runState && readGsdState(cwd, featureCode)?.status === 'running') {
      try { flushState(stepCtx, { status: 'failed' }); } catch { /* best-effort */ }
      // COMP-GSD-7-EVENTLOG: record the failure (only when a run actually started
      // — a pre-checkpoint throw left no running state and gets no event). Append
      // is best-effort; never mask the original error.
      appendGsdEvent(cwd, featureCode, 'failed', { reason: err?.message ?? 'error' });
    }
    throw err;
  } finally {
    let routingError;
    try { await recoverRoutingEvidence(stepCtx); } catch (error) { routingError = error; }
    // COMP-GSD-6-WATCHDOG: stop the independent heartbeat timer.
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    // COMP-GSD-6: release the live-run lock if THIS process claimed it.
    if (runLockClaimed) releaseRunLock(cwd, featureCode);
    // COMP-GSD-4: release the resume claim ONLY if THIS process claimed it
    // (ownership-aware — never clobber a concurrent run's valid claim, and don't
    // release after losing the claim race). pause.json persists for --resume
    // unless a clean complete cleared it above.
    if (lockClaimed) releasePauseLock(cwd, featureCode);
    if (routingPrimaryError && routingPrimaryError.code !== 'EARLIER_AGENTS_LEFT') {
      await closeBrokenOffRun(stratum, join(cwd, '.compose', 'data'), { featureCode, flowId: stepCtx?.flowId }, { routing: stepCtx?.routing });
    }
    if (ownsStratum) {
      try { await stratum.close(); } catch { /* best-effort */ }
    }
    const status = stepCtx?.runState?.status ?? 'failed';
    await finishWork(work, { status, suspended: ['stuck', 'budget', 'waiting_gate'].includes(status), reason: routingPrimaryError?.message ?? stepCtx?.shipProblem });
    if (routingError && !routingIntegrityError(routingPrimaryError)) throw routingError;
  }
}

// COMP-GSD-7: a report failure must never fail the run, it is a derived artifact.
function writeMilestoneReport(cwd, featureCode) {
  try {
    const r = generateGsdMilestoneReport(featureCode, cwd);
    if (!r.ok) console.warn(`[gsd] milestone report skipped: ${r.error}`);
  } catch (err) {
    console.warn(`[gsd] milestone report generation failed: ${err.message}`);
  }
}

/** The records of a guided build whose merge happened after its program had ended. A newer run of the item keeps its own. */
export function closeDeliveredGsd({ project, code, flowId, delivery }) {
  const state = readGsdState(project, code);
  if (!state || state.flowId !== flowId || state.status === 'complete') return;
  clearPauseFile(project, code);
  appendGsdEvent(project, code, 'completed', { commit: delivery.commit });
  writeGsdState(project, code, { ...state, status: 'complete', phase: 'done', reason: undefined, deliveredCommit: delivery.commit, completedAt: new Date().toISOString() });
  writeMilestoneReport(project, code);
}

// ---------- Internals ----------

export function resolveGateCommands(cwd, override) {
  if (Array.isArray(override) && override.length > 0) return override;
  // loadProjectConfig() returns raw .compose/compose.json — does NOT merge
  // defaults — so we must do our own fallback.
  // An unreadable file throws: the project's own checks are never swapped for the default ones.
  const cfg = readProjectConfig(cwd) ?? {};
  if (Array.isArray(cfg.gateCommands) && cfg.gateCommands.length > 0) return cfg.gateCommands;
  return [...DEFAULT_GATE_COMMANDS];
}

// COMP-PAR-MERGE-QUEUE: resolve the fast per-task pre-merge gate. Mirrors
// resolveGateCommands but defaults to lint+build (no full test suite). Honors
// `.compose/compose.json#preMergeGate`, else falls back to the non-test subset
// of `gateCommands`, else DEFAULT_FAST_GATE.
export function resolvePreMergeGate(cwd, override) {
  if (Array.isArray(override) && override.length > 0) return override;
  const cfg = readProjectConfig(cwd) ?? {};
  if (Array.isArray(cfg.preMergeGate) && cfg.preMergeGate.length > 0) return cfg.preMergeGate;
  if (Array.isArray(cfg.gateCommands) && cfg.gateCommands.length > 0) {
    const fast = cfg.gateCommands.filter((c) => !/\btest\b/.test(c));
    if (fast.length > 0) return fast;
  }
  return [...DEFAULT_FAST_GATE];
}

export async function runOneStep(response, ctx) {
  routingArtifactsFor(ctx);
  const { stratum, cwd, featureCode, localSpec, localSpecDigest } = ctx;
  const targetCwd = ctx.work?.cwd ?? cwd;
  const flowId = response.runId;

  if (response.status === 'ready') {
    const ready = response.ready ?? [];
    if (ready.length === 0) throw new Error('runGsd: TS engine returned ready without a ready entry');
    const descriptor = ready.find(isConsumerDescriptor);
    if (descriptor) {
      if (!ctx.consumerArtifacts) {
        ctx.consumerArtifacts = new ConsumerFanoutArtifacts({
          runId: flowId,
          targetCwd,
          artifactRoot: ctx.consumerArtifactsRoot,
          revisionDigest: descriptor.revisionDigest,
          specDigest: localSpecDigest,
          profilesDigest: ctx.profileDigest,
        });
      }
      ctx.consumerArtifacts.isolateOpenWork = true;
      ctx.consumerArtifacts.bindRunRevision({
        revisionDigest: descriptor.revisionDigest,
        specDigest: localSpecDigest,
        profilesDigest: ctx.profileDigest,
      });
      ctx.artifacts = ctx.consumerArtifacts;
      // This audit already serves issuance recovery on legacy runs; admission
      // uses it only when this step opts into wave policies.
      const audit = await stratum.audit(flowId);
      const configured = ctx.pipelineProfiles?.[descriptor.step]?.tier_from || ctx.pipelineProfiles?._consumer?.[descriptor.step] || ctx.routing;
      const admission = configured ? await admitConsumerWave({ descriptor, descriptors: ready.filter(isConsumerDescriptor), audit,
        localSpec, profiles: ctx.pipelineProfiles, artifacts: ctx.consumerArtifacts, stratum, flowId, routing: ctx.routing }) : null;
      // D7(a): render the exact TaskResult path from the item's task id (the
      // fanout `over` is decompose_gsd.output.tasks, indexed by itemIndex).
      const consumerItem = descriptor.item;
      const taskResultPath = consumerItem?.id
        ? gsdTaskResultPath(featureCode, consumerItem.id)
        : undefined;
      try {
        return await runConsumerIssuance({
          descriptor,
          admission,
          flowId,
          stratum,
          artifacts: ctx.consumerArtifacts,
          audit,
          localSpec,
          // D2(b): onUsage debits each item's agent usage into the cumulative
          // ledger. D2(a): per-item wall-clock ceiling from gsd.budget.per_task_ms.
          // D3: the stuck detector observes this item's agent tool events.
          // D7(a): taskResultPath spells out the exact TaskResult filename.
          // I3: `gsd: true` is the REAL GSD marker the milestone instrumentation
          // in runConsumerIssuance keys on — every consumer item dispatched here is
          // by definition a GSD task, so timing.json + diffs/<id>.diff are written
          // for the milestone report. The build consumer path omits it (no marker),
          // so build-mode fanout stays byte-identical.
          context: { routing: ctx.routing, pipelineProfiles: ctx.pipelineProfiles, artifacts: ctx.consumerArtifacts, cwd: targetCwd, projectCwd: cwd, work: ctx.work, featureCode, flowId, receiptsMode: ctx.receiptsMode, gsd: true, gsdTaskId: consumerItem?.id, filesChanged: ctx.filesChanged, onUsage: (usage, meta) => recordTsAgentUsage(ctx, usage, meta), taskResultPath },
          // runAndNormalize narrates via progress.debug/warn/info/toolUse — gsd
          // has no cockpit, so a COMPLETE no-op (not just stepStart/stepDone) is
          // required or the item throws "progress.debug is not a function".
          progress: NOOP_PROGRESS,
          streamWriter: { write(event) {
            if (event.type === 'step_model') appendGsdEvent(cwd, featureCode, 'step_model', event);
          } },
          profile: ctx.pipelineProfiles?.[descriptor.step]?.default ?? ctx.pipelineProfiles?.[descriptor.step],
          perItemTimeoutMs: ctx.perItemTimeoutMs,
          stuckDetector: ctx.stuckDetector,
          waitSignal: ctx.waitSignal,
        });
      } catch (error) {
        // D3: a stuck verdict halts the run. Persist the diagnostic + resume
        // state and return a terminal `stuck` envelope so runGsd's loop exits.
        if (!(error instanceof ConsumerStuckError)) throw error;
        const verdict = {
          taskId: error.taskId,
          signal: error.verdict?.signal,
          detail: error.verdict?.detail,
          attemptCounts: ctx.stuckDetector?.attemptCounts?.(error.taskId) ?? {},
        };
        ctx.stuck = verdict;
        writeStuckArtifacts(ctx, { flow_id: flowId, step_id: descriptor.step ?? descriptor.id }, verdict);
        return { status: 'stuck', flow_id: flowId, step_id: descriptor.step ?? descriptor.id };
      }
    }

    const step = ready[0];
    ctx.lastStepId = step.id;
    if (step.id === 'ship_gsd') {
      const shared = (ctx.consumerArtifacts?.journal.mergeTransactions ?? [])
        .filter(round => round.state === 'complete').flatMap(round => round.beside ?? []);
      if (shared.length) throw partialShip(shared);
      const result = await executeShipStep(
        featureCode,
        targetCwd,
        cwd,
        { ...ctx, cwd: targetCwd, projectCwd: cwd, featureCode, mode: 'feature', gsd: true, artifacts: ctx.consumerArtifacts },
        ctx.blueprintText?.match(/^#\s+(.+)$/m)?.[1].trim() || 'Apply the approved guided build',
        null,
      );
      ctx.shipProblem = result.outcome === 'failed' ? result.summary : null;
      if (result.outcome === 'complete' && ctx.filesChanged?.length) {
        // A later edit, or a staged draft, can also disqualify a lane file during tests.
        const dirty = uncommittedFiles(targetCwd);
        if (!dirty) throw new Error('Could not verify which GSD files were committed. Check the project before continuing.');
        const left = dirty.filter(file => ctx.filesChanged.includes(file));
        if (left.length) throw partialShip(left);
      }
      // COMP-SHIP-CONTRACT: narrow to PhaseResult before reporting. The raw
      // return carries `commit`/`filesChanged`/`testsAttested`, which the
      // strict contract rejects — attempt 1 was failing on unrecognized keys and
      // only "succeeding" because attempt 2 re-ran ship, found nothing left to
      // stage, and returned the field-less "already committed" shape.
      return stratum.stepDone(
        flowId, step.id, { output: toPhaseResultOutput(result) }, step.dispatchToken,
      );
    }
    if (step.id === 'decompose_gsd' && ctx.resumeTaskGraph) {
      ctx.lastTaskGraph = ctx.resumeTaskGraph;
      return stratum.stepDone(
        flowId, step.id, { output: ctx.resumeTaskGraph }, step.dispatchToken,
      );
    }

    // D2(b): dispatch via agentRun (not runAgentText) so the TS complete
    // envelope's usage is captured and debited into the cumulative ledger.
    if ((step.agent ?? 'claude').split(':')[0] === 'devin') {
      throw new Error('devin is not supported for GSD direct steps yet (COMP-AGENT-DEVIN-1); use a consumer fan-out stage');
    }
    const admission = admitOrdinaryRoute({ descriptor: step, localSpec, context: ctx });
    const issuance = prepareRoutingIssuance({ descriptor: step, admission, context: ctx });
    await launchRoutingIssuance(ctx, issuance);
    const routingCalls = callsForRouting(ctx, issuance, issuance ? null : 'engine-judged', step);
    let runOut;
    try {
      runOut = await stratum.agentRun(step.agent ?? 'claude', step.do ?? '', routingCallOptions({
        ...(routingCalls ? { routingCalls } : {}),
        cwd: targetCwd,
        flow: flowTag(flowId, step.id),
        telemetry: {
          site: 'gsd',
          project_cwd: cwd,
          feature_code: featureCode,
          step_id: step.id,
          ...(typeof step.attempt === 'number' ? { attempt: step.attempt } : {}),
        },
      }));
    } catch (error) {
      if (issuance) routingEvent(ctx, issuance, 'uncertain', { reason: error.message });
      if (ctx.routing && routingIntegrityError(error)) throw error;
      if (error?.usage) {
        await recordTsAgentUsage(ctx, error.usage, {
          stepId: step.id,
          source: 'main',
          dispatchId: error.dispatchId,
        });
      }
      if (issuance && routingCallsTerminated(ctx, issuance)) await reportRoutingStep(ctx, step, issuance,
        { failure: error.message, ...telemetryField(error?.telemetry) });
      throw error;
    }
    const text = runOut?.text ?? '';
    const directUsage = runOut?.usage && typeof runOut.usage === 'object'
      ? {
          ...runOut.usage,
          dispatch_id: runOut.dispatchId,
          model: runOut.telemetry?.model ?? runOut.usage.model ?? 'unknown',
          ...(runOut.telemetry?.effort ? { effort: runOut.telemetry.effort } : {}),
          duration_ms: runOut.telemetry?.durationMs ?? runOut.usage.duration_ms ?? runOut.usage.ms ?? 0,
          ...(['reported', 'estimated'].includes(runOut.usage.usd_source)
            ? { usd_source: runOut.usage.usd_source }
            : {}),
        }
      : runOut?.usage;
    await recordTsAgentUsage(ctx, directUsage, { stepId: step.id, source: 'main' });
    // V1: also report usage in the step_done envelope so the ENGINE debits its
    // flow budget (not just compose's cumulative ledger above).
    const ordinaryUsage = ctx.receiptsMode ? null : toEngineUsage(runOut?.usage);
    let result;
    try {
      result = parseJsonFromText(text);
    } catch (err) {
      if (issuance) await reportRoutingStep(ctx, step, issuance, { failure: `Unparseable JSON: ${err.message}`, ...telemetryField(runOut?.telemetry) });
      throw new Error(`runGsd: step ${step.id} agent did not return parseable JSON: ${err.message}`);
    }
    if (step.id === 'decompose_gsd') {
      try {
        result = validateAndRepairTaskGraph(result, ctx.blueprintText, ctx.preMergeGate ?? ctx.gateCommands);
      } catch (err) {
        // F6: an ownership conflict is an expected, retryable rejection. Send a
        // FAILURE step_done envelope (not a thrown abort) so decompose_gsd's
        // declared attempts govern — the engine retries with previousFailure
        // feedback. Genuinely unexpected errors still propagate.
        if (!(err instanceof TaskGraphOwnershipError) && !(err instanceof TaskGraphDuplicateIdError)) throw err;
        return reportRoutingStep(ctx, step, issuance,
          { failure: err.message, ...(ordinaryUsage ? { usage: ordinaryUsage } : {}), ...telemetryField(runOut?.telemetry) });
      }
      ctx.lastTaskGraph = result;
      if (ctx.runState) {
        flushState(ctx, {
          phase: 'execute',
          resumeReady: true,
          decomposedTasks: (result.tasks ?? []).map((task) => ({ ...task })),
        });
      }
    }
    return reportRoutingStep(ctx, step, issuance,
      { output: result, ...(ordinaryUsage ? { usage: ordinaryUsage } : {}), ...telemetryField(runOut?.telemetry) });
  }

  if (response.status === 'running') {
    const audit = await stratum.audit(flowId);
    const waiting = Object.entries(audit?.steps ?? {})
      .find(([, state]) => state?.status === 'waiting_gate');
    if (!waiting) throw new Error('runGsd: TS engine is running without ready work or a waiting gate');
    const [gateStepId, gateState] = waiting;
    const steps = localSpec.flows[localSpec.flows.entry].steps;
    const gateStep = steps.find((step) => step.id === gateStepId);
    const predecessorIds = new Set(gateStep?.after ?? []);
    const fanoutStep = steps.find((step) => predecessorIds.has(step.id) && step.fanout?.dispatch === 'consumer');
    const outputDecision = ctx.artifacts ? await evaluateConfiguredGate(ctx, { localSpec, gateStepId,
      gateToken: gateState.gateToken, audit }) : null;
    if (outputDecision && !outputDecision.outcome) return { status: 'waiting_gate', flowId,
      gateToken: gateState.gateToken, reason: outputDecision.reason };
    const resolveGateWithConsumerMerge = async (requestedOutcome, requestedRationale) => {
      const captured = await captureRoutingGate(ctx, { gateStepId, gateToken: gateState.gateToken, localSpec });
      if (!fanoutStep && !outputDecision) throw new Error(`runGsd: unexpected non-consumer gate ${gateStepId} on the TS path`);
      if (fanoutStep && !ctx.consumerArtifacts) {
        ctx.consumerArtifacts = new ConsumerFanoutArtifacts({ runId: flowId, targetCwd,
          revisionDigest: response.revisionDigest, specDigest: localSpecDigest, profilesDigest: ctx.profileDigest });
      }
      const artifacts = fanoutStep ? ctx.consumerArtifacts : null;
      if (artifacts) ctx.artifacts = artifacts;
      if (ctx.pipelineProfiles?._consumer?.[fanoutStep?.id]?.checkpoint_gate === gateStepId) {
        artifacts.initializeWave({ ref: `refs/heads/compose/wave/${flowId}`, profilesDigest: ctx.profileDigest });
      }
      let transaction;
      let outcome = requestedOutcome;
      let rationale = requestedRationale;
      if (artifacts) {
        artifacts.recordGateBinding({ gateStepId, fanoutStepId: fanoutStep.id });
        try {
          transaction = artifacts.prepareMerge({ gateStepId, gateToken: gateState.gateToken, fanoutStepId: fanoutStep.id, audit });
          if (outcome === 'approve') {
            const merged = await artifacts.applyMerge(transaction);
            ctx.filesChanged = [...new Set([...ctx.filesChanged, ...mergeOutputs(targetCwd, merged)])];
          }
          else artifacts.restoreMergeBaseline(transaction, audit);
        } catch (error) {
          if (!(error instanceof ConsumerMergeDecisionError)) throw error;
          outcome = gateStep?.gate?.on_revise ? 'revise' : 'kill';
          rationale = `${error.code}: ${error.message}`;
          transaction ??= artifacts?.journal?.mergeTransactions?.find(e => e.gateToken === gateState.gateToken);
          if (transaction) artifacts.restoreMergeBaseline(transaction, audit);
        }
      }
      const disposition = prepareRoutingGate(ctx, captured, { audit, mergeGate: Boolean(fanoutStep), mergeEvidence: transaction ? structuredClone(transaction) : null,
        requestedDecision: { decision: requestedOutcome, rationale: requestedRationale ?? '', resolver: 'system' },
        finalProposedDecision: { decision: outcome, rationale: rationale ?? '', resolver: 'system' } });
      let next;
      try {
        next = await stratum.gateResolve(flowId, gateStepId, outcome, rationale, 'system', gateState.gateToken);
        acknowledgeRoutingGate(ctx, disposition, next);
      } catch (error) {
        if (ctx.routing && routingIntegrityError(error)) throw error;
        const current = await stratum.audit(flowId);
        acknowledgeRoutingGate(ctx, disposition, null, current);
        const ordinal = (audit.events ?? []).filter(e => e.type === 'gate_resolved' && e.stepId === gateStepId).length;
        const confirmed = (current.events ?? []).filter(e => e.type === 'gate_resolved' && e.stepId === gateStepId)[ordinal]?.detail?.decision;
        if (!confirmed) throw error;
        outcome = confirmed;
        if (artifacts && outcome === 'approve') {
          artifacts.markGateResolved(transaction, outcome);
          await publishConsumerCheckpoint(ctx, transaction);
        }
        next = await stratum.resume(flowId);
      }
      if (artifacts) {
        artifacts.markGateResolved(transaction, outcome);
        if (outcome === 'approve') {
          await publishConsumerCheckpoint(ctx, transaction);
          projectTaskResults(ctx, artifacts, transaction);
        }
        if (outcome !== 'revise') artifacts.cleanupWorktrees(`GSD merge gate ${outcome}`,
          { approvedOnly: outcome === 'approve', ended: outcome !== 'approve' });
        if (outcome !== 'revise') for (const note of handWorkNotes(artifacts.journal, { complete: outcome === 'approve' })) console.log(note);
      }
      if (outputDecision) await reportWaveEvidence(ctx, 'gate_decision', gateState.gateToken,
        { ...outputDecision, outcome, rationale }, 'accepted');
      await recoverRoutingEvidence(ctx);
      return next;
    };
    return resolveGateWithConsumerMerge(outputDecision?.outcome ?? 'approve', outputDecision?.rationale ?? 'consumer fanout artifacts merged');
  }

  return response;
}

function partialShip(files) {
  return new Error('GSD work was not committed in these files: ' + [...new Set(files)].join(', ') +
    '. They have other changes too. Review the files in the project before committing.');
}

/**
 * F6: raised by validateAndRepairTaskGraph on a files_owned conflict. A typed
 * class lets the decompose_gsd site distinguish this expected, retryable rejection
 * (→ failure step_done envelope, engine attempts govern) from a genuinely
 * unexpected error (which still propagates).
 */
export class TaskGraphOwnershipError extends Error {
  constructor(conflict) {
    super(`decompose_gsd file-ownership conflict: ${conflict}`);
    this.name = 'TaskGraphOwnershipError';
    this.conflict = conflict;
  }
}

/**
 * Raised by validateAndRepairTaskGraph when two tasks share an `id`. Task ids are
 * the primary key for EVERY GSD id-keyed system: the blackboard, `results/<id>.json`,
 * the milestone timing/diff instrumentation (keyed by gsdTaskId), and the stuck
 * detector's per-task bookkeeping. A duplicate id silently cross-contaminates all of
 * them (last-writer-wins results, inherited detector state), so reject it up front —
 * a retryable malformed-decompose rejection, same channel as the ownership conflict.
 */
export class TaskGraphDuplicateIdError extends Error {
  constructor(id) {
    super(`decompose_gsd duplicate task id: ${id} (task ids must be unique)`);
    this.name = 'TaskGraphDuplicateIdError';
    this.id = id;
  }
}

export function validateAndRepairTaskGraph(taskGraph, blueprintText, gateCommands) {
  // D5: deterministic file-ownership enforcement — reject overlapping
  // files_owned before any repair. Two tasks owning the same file would race
  // in their worktrees and collide at merge; fail loudly with the conflict.
  const conflict = filesOwnedConflict(taskGraph?.tasks);
  if (conflict) throw new TaskGraphOwnershipError(conflict);

  // Unique-id enforcement — every id-keyed GSD system (blackboard, results,
  // milestone instrumentation, stuck detector) assumes task ids are unique.
  const seenIds = new Set();
  for (const task of taskGraph?.tasks ?? []) {
    if (task?.id == null) continue;
    if (seenIds.has(task.id)) throw new TaskGraphDuplicateIdError(task.id);
    seenIds.add(task.id);
  }

  // Structural check via enrichTaskGraph. Throws on orphan slice/task —
  // that's a "fail loudly" case (no reliable repair path).
  const enriched = enrichTaskGraph(taskGraph, blueprintText);

  // Per-task description check. The agent must produce a description with
  // all six required sections (per T4 prompt contract). If ANY section
  // marker is missing, repair via buildTaskDescription. Length-only would
  // miss long-but-malformed strings.
  const enrichedById = new Map(enriched.tasks.map((t) => [t.id, t]));
  const repairedTasks = enriched.tasks.map((task) => {
    if (typeof task.description === 'string' && hasAllRequiredSections(task.description)) {
      return task;
    }
    // Repair: synthesize a fresh description.
    const sliceText = extractSliceTextForTask(blueprintText, task);
    const upstream = (task.depends_on || [])
      .map((dep) => enrichedById.get(dep))
      .filter(Boolean);
    const fresh = buildTaskDescription({
      task,
      slice: sliceText,
      upstreamTasks: upstream,
      gateCommands,
    });
    return { ...task, description: fresh };
  });

  return { tasks: repairedTasks };
}

const REQUIRED_DESCRIPTION_SECTIONS = [
  'Symbols you must produce',
  'Symbols you may consume from upstream tasks',
  'Boundary Map slice',
  'Upstream tasks',
  'GATES',
];

function hasAllRequiredSections(description) {
  for (const marker of REQUIRED_DESCRIPTION_SECTIONS) {
    if (!description.includes(marker)) return false;
  }
  return true;
}

function extractSliceTextForTask(blueprintText, task) {
  // Find any Boundary Map slice whose File Plan files match the task's
  // files_owned. We don't have a sliceId here, so we scan slice blocks for
  // the first one whose File Plan ⊆ task.files_owned. Best-effort — only
  // used in the description-repair path.
  const lines = blueprintText.split(/\r?\n/);
  const owned = new Set(task.files_owned || []);
  const blocks = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^### (S\d{2,})/);
    if (m) {
      if (cur) blocks.push(cur);
      cur = { id: m[1], start: i, end: lines.length };
    } else if (cur && /^### S\d/.test(lines[i])) {
      cur.end = i;
      blocks.push(cur);
      cur = null;
    } else if (cur && /^## /.test(lines[i])) {
      cur.end = i;
      blocks.push(cur);
      cur = null;
    }
  }
  if (cur) blocks.push(cur);
  for (const b of blocks) {
    const block = lines.slice(b.start, b.end).join('\n');
    const fpMatch = block.match(/^File Plan\s*:\s*(.+)$/m);
    if (!fpMatch) continue;
    const files = [...fpMatch[1].matchAll(/`([^`]+)`/g)].map((mm) => mm[1].trim());
    if (files.length > 0 && files.every((f) => owned.has(f))) {
      return block;
    }
  }
  return '';
}

function parseJsonFromText(text) {
  // Strip code fences if present.
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
  const body = fenced ? fenced[1] : trimmed;
  return JSON.parse(body);
}

function collectBlackboard(cwd, featureCode) {
  const dir = join(cwd, '.compose', 'gsd', featureCode, 'results');
  if (!existsSync(dir)) return {};
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const out = {};
  const failures = [];
  for (const f of files) {
    const taskId = f.replace(/\.json$/, '');
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
    } catch (err) {
      failures.push(`${f}: unreadable JSON (${err.message})`);
      continue;
    }
    const v = validateTaskResult(parsed);
    if (v.ok) {
      out[taskId] = parsed;
    } else {
      failures.push(`${f}: ${v.errors.join('; ')}`);
    }
  }
  if (failures.length > 0) {
    // Plan T6 acceptance: blackboard must contain one VALIDATED entry per task.
    // A partial blackboard is worse than no blackboard — fail loudly.
    throw new Error(
      `runGsd: ${failures.length} TaskResult file(s) failed validation; refusing to write partial blackboard:\n  - ${failures.join('\n  - ')}`,
    );
  }
  return out;
}

// ===========================================================================
// COMP-GSD-5: stuck detection + resume
// ===========================================================================

function gsdDir(cwd, featureCode) {
  return join(cwd, '.compose', 'gsd', featureCode);
}

// ===========================================================================
// COMP-GSD-6: run.lock (live-run exclusivity) + state.json flush helpers
// ===========================================================================

const RUN_LOCK_STALE_MS = 90000;

function runLockDir(cwd, featureCode) {
  return join(gsdDir(cwd, featureCode), 'run.lock');
}

// Atomically take over a stale lock dir. The naive `rmSync` + `mkdirSync` is
// racy — two reclaimers can both see "stale", both rm, and one deletes the
// other's fresh lock. renameSync IS atomic, so only one racer can rename the
// stale dir aside; the loser gets ENOENT. The winner removes the renamed copy
// and re-creates the lock; if a NEW claimant raced into the freed name first,
// our mkdir gets EEXIST and we (correctly) report we lost. Returns true iff WE
// recreated the lock.
function takeoverStaleLock(lockPath) {
  const aside = `${lockPath}.stale.${process.pid}.${Date.now()}`;
  try {
    renameSync(lockPath, aside); // atomic — loser gets ENOENT
  } catch {
    return false; // another racer already took it over (or it vanished)
  }
  try { rmSync(aside, { recursive: true, force: true }); } catch { /* best-effort */ }
  try {
    mkdirSync(lockPath);
    return true;
  } catch (err) {
    if (err.code === 'EEXIST') return false; // a fresh claimant won the freed name
    throw err;
  }
}

// Read the owning pid for a run.lock: run.lock/owner.json first (lock-local
// record), then state.json (Codex review precedence). Returns a number or null.
function runLockOwnerPid(cwd, featureCode) {
  const ownerPath = join(runLockDir(cwd, featureCode), 'owner.json');
  if (existsSync(ownerPath)) {
    try {
      const o = JSON.parse(readFileSync(ownerPath, 'utf-8'));
      if (typeof o.pid === 'number') return o.pid;
    } catch { /* fall through to state.json */ }
  }
  const state = readGsdState(cwd, featureCode);
  return typeof state?.pid === 'number' ? state.pid : null;
}

// Atomic live-run claim, taken BEFORE the first stratum side effect. mkdirSync
// is atomic on POSIX: the loser gets EEXIST. On EEXIST we take over a STALE lock
// — owner pid dead, OR (no owner record AND lock-dir mtime older than the stale
// window, which covers the sub-ms gap before owner.json lands). A live owner
// refuses. Writes run.lock/owner.json {pid,startedAt} immediately after winning.
export function claimRunLock(cwd, featureCode) {
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const lock = runLockDir(cwd, featureCode);
  const write = () => {
    replaceFile(
      join(lock, 'owner.json'),
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2),
      { flush: true },
    );
  };
  try {
    mkdirSync(lock);
    write();
    return;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  // EEXIST — decide stale vs live.
  const ownerPid = runLockOwnerPid(cwd, featureCode);
  let stale = false;
  if (typeof ownerPid === 'number') {
    stale = !pidAlive(ownerPid);
  } else {
    // No owner record yet: fall back to lock-dir age.
    try {
      stale = Date.now() - statSync(lock).mtimeMs > RUN_LOCK_STALE_MS;
    } catch { stale = true; }
  }
  if (!stale) {
    throw new Error(
      `runGsd: another gsd run owns ${featureCode} (.compose/gsd/${featureCode}/run.lock, ` +
        `pid ${ownerPid ?? 'unknown'} alive). Refusing to start a concurrent run.`,
    );
  }
  // Atomic stale takeover (rename-aside). If we lose the takeover race, another
  // run now legitimately owns the feature — refuse.
  if (!takeoverStaleLock(lock)) {
    throw new Error(
      `runGsd: another gsd run claimed ${featureCode} during stale-lock takeover. ` +
        `Refusing to start a concurrent run.`,
    );
  }
  write();
}

export function releaseRunLock(cwd, featureCode) {
  rmSync(runLockDir(cwd, featureCode), { recursive: true, force: true });
}

// Merge a patch into ctx.runState and atomically flush state.json. ctx.runState
// is the single in-memory source of truth; every flush restamps heartbeatAt.
function flushState(ctx, patch) {
  ctx.runState = { ...(ctx.runState ?? {}), ...patch };
  writeGsdState(ctx.cwd, ctx.featureCode, ctx.runState);
}

// COMP-GSD-7-EVENTLOG: emit a `task_completed` event for each task that has
// completed since the last emit. Dedupes via ctx.emittedCompletions (seeded from
// the run's initial completed snapshot, so a resume never re-fires prior-session
// completions). Called at the execute-merge checkpoint and before each halt
// (stuck/budget) — the halt paths return early, before the merge checkpoint.
function emitCompletionDeltas(ctx, completedIds) {
  if (!ctx?.emittedCompletions) return;
  const ids = completedIds ?? collectCompletedTaskIds(ctx.cwd, ctx.featureCode);
  for (const id of ids) {
    if (!id || ctx.emittedCompletions.has(id)) continue;
    ctx.emittedCompletions.add(id);
    appendGsdEvent(ctx.cwd, ctx.featureCode, 'task_completed', { taskId: id });
  }
}

// COMP-GSD-7-EVENTLOG: emit a `phase` event the first time a phase is entered.
// Deduped via ctx.emittedPhases — runState.phase is set to 'execute' before the
// execute-merge checkpoint runs, so it can't itself gate the emission.
function emitPhaseOnce(ctx, phase) {
  if (!ctx?.emittedPhases || ctx.emittedPhases.has(phase)) return;
  ctx.emittedPhases.add(phase);
  appendGsdEvent(ctx.cwd, ctx.featureCode, 'phase', { phase });
}

/**
 * Build a GsdStuckDetector from `.compose/compose.json` `gsd.stuck.*`, falling
 * back to documented defaults (sameFileEdits=3, errorRepeats=3,
 * noProgressCalls=8, wallClockMs=600000). Config keys use snake_case to match
 * the design table; the detector takes camelCase.
 */
export function buildStuckDetector(cwd) {
  const cfg = readGsdStuckConfig(cwd);
  return new GsdStuckDetector({
    sameFileEdits: cfg.same_file_edits ?? DEFAULT_THRESHOLDS.sameFileEdits,
    errorRepeats: cfg.error_repeats ?? DEFAULT_THRESHOLDS.errorRepeats,
    noProgressCalls: cfg.no_progress_calls ?? DEFAULT_THRESHOLDS.noProgressCalls,
    wallClockMs: cfg.wall_clock_ms ?? DEFAULT_THRESHOLDS.wallClockMs,
  });
}

function readGsdStuckConfig(cwd) {
  return readProjectConfig(cwd)?.gsd?.stuck ?? {};
}

/**
 * Task ids whose VALIDATED TaskResult is already known — the union of the
 * persisted blackboard and any per-task result files that validate. Lenient
 * (does NOT throw on a bad file) because at stuck-halt time the run is being
 * abandoned, not finalized.
 */
function collectCompletedTaskIds(cwd, featureCode) {
  const done = new Set(Object.keys(readBlackboard(featureCode, { cwd }) ?? {}));
  const dir = join(gsdDir(cwd, featureCode), 'results');
  if (existsSync(dir)) {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      try {
        const parsed = JSON.parse(readFileSync(join(dir, f), 'utf-8'));
        if (validateTaskResult(parsed).ok) done.add(f.replace(/\.json$/, ''));
      } catch { /* skip unreadable */ }
    }
  }
  return [...done];
}

/** Best-effort unified diff of the whole working tree (for the stuck.md triage). */
function captureWorkingDiff(cwd) {
  try {
    return gitText(['diff', 'HEAD'], {
      cwd, encoding: 'utf-8', timeout: 5000, maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

/**
 * Persist the stuck diagnostic (stuck.md + stuck.json, per
 * contracts/gsd-stuck.json#stuck) AND the resume state (pause.json, per
 * #pause). decomposedTasks is the FULL task list (from the dispatch envelope),
 * persisted so --resume does not re-decompose. completedTaskIds comes from the
 * blackboard / results dir.
 */
function writeStuckArtifacts(ctx, dispatchResponse, verdict) {
  const { cwd, featureCode } = ctx;
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString();

  // Persist the FULLY-ENRICHED task graph (captured at decompose) so --resume
  // re-dispatches the unfinished subset WITHOUT re-decomposing or re-enriching.
  // Fall back to the dispatch envelope's tasks only if enrichment wasn't seen.
  const sourceTasks = ctx.lastTaskGraph?.tasks ?? dispatchResponse.tasks ?? [];
  const decomposedTasks = sourceTasks.map((t) => ({ ...t }));
  const completedTaskIds = collectCompletedTaskIds(cwd, featureCode);
  const partialDiff = captureWorkingDiff(ctx.work?.cwd ?? cwd);

  const stuck = {
    feature: featureCode,
    taskId: verdict.taskId,
    signal: verdict.signal,
    detail: verdict.detail,
    attemptCounts: verdict.attemptCounts ?? {},
    ts,
  };
  if (partialDiff) stuck.partialDiff = partialDiff;
  replaceFile(join(dir, 'stuck.json'), JSON.stringify(stuck, null, 2) + '\n', { flush: true });

  const pause = {
    flowId: dispatchResponse.flow_id,
    stepId: dispatchResponse.step_id,
    stuckTaskId: verdict.taskId,
    signal: verdict.signal,
    detail: verdict.detail,
    decomposedTasks,
    completedTaskIds,
    pid: process.pid,
    mode: 'gsd',
    ts,
  };
  replaceFile(join(dir, 'pause.json'), JSON.stringify(pause, null, 2) + '\n', { flush: true });

  replaceFile(join(dir, 'stuck.md'), renderStuckMarkdown(stuck, pause), { flush: true });
}

function renderStuckMarkdown(stuck, pause) {
  const remaining = pause.decomposedTasks
    .map((t) => t.id)
    .filter((id) => !pause.completedTaskIds.includes(id));
  return `# GSD stuck: ${stuck.feature}

**Signal:** \`${stuck.signal}\`
**Stuck task:** \`${stuck.taskId}\`
**Detected:** ${stuck.ts}

## What happened

${stuck.detail}

Attempt counts at halt:
- same-file edits (max across files): ${stuck.attemptCounts.sameFileEdits ?? 0}
- error repeats (max across hashes): ${stuck.attemptCounts.errorRepeats ?? 0}
- consecutive no-progress calls: ${stuck.attemptCounts.noProgressCalls ?? 0}

The in-flight task was cancelled and the run halted cleanly.

## Resume or abort

Completed tasks (already in the blackboard, will be skipped): ${pause.completedTaskIds.length ? pause.completedTaskIds.map((x) => `\`${x}\``).join(', ') : '(none)'}
Tasks that will re-dispatch on resume: ${remaining.length ? remaining.map((x) => `\`${x}\``).join(', ') : '(none)'}

- **Resume:** \`compose gsd ${stuck.feature} --resume\` — re-dispatches the unfinished tasks into fresh worktrees.
- **Abort:** delete \`.compose/gsd/${stuck.feature}/pause.json\` and start over.

State for resume is in \`pause.json\` (schema: \`contracts/gsd-stuck.json#/definitions/pause\`).
`;
}

/**
 * --resume: read pause.json, enforce the ownership + mode guard (mirrors
 * `compose fix --resume`, bin/compose.js:1933), and return the persisted task
 * graph filtered to exclude completedTaskIds. Throws (caller surfaces the
 * message + exits 1) when there is nothing to resume or the guard fails.
 *
 * COMP-GSD-4: `claim` (default true) controls the atomic pause.lock ownership
 * claim. runGsd passes `{claim:false}` and claims later (claimResumeLock) as
 * the first statement INSIDE its try, so the run-loop's finally always releases
 * the lock — no strand on a budget/stuck re-halt or a pre-dispatch throw. The
 * CLI/test callers keep the default (read+guard+claim in one call).
 */
export function loadResumeTaskGraph(cwd, featureCode, { claim = true, details = false } = {}) {
  const pausePath = join(gsdDir(cwd, featureCode), 'pause.json');
  const hasPause = existsSync(pausePath);
  let pause;
  if (hasPause) {
    try {
      pause = JSON.parse(readFileSync(pausePath, 'utf-8'));
    } catch (err) {
      throw new Error(`runGsd: pause.json for ${featureCode} is unreadable: ${err.message}`);
    }
  }
  const state = readGsdState(cwd, featureCode);
  // state.json records the latest run that persisted a checkpoint. A pause
  // from a different run cannot supersede that run's routing lineage, even
  // when the continuation died before it could replace/remove the old pause.
  // Use recorded participation, not current route flags; unindexed legacy
  // runs retain their pause-first resume behavior.
  const newerRoutingRun = hasPause && state?.flowId && state.flowId !== pause.flowId
    && pendingRoutingPlans({ cwd, featureCode }).some(p => p.binding?.runId === state.flowId);
  if (!hasPause || newerRoutingRun) {
    // COMP-GSD-6 crash bridge: a hard crash never reaches the stuck/budget halt
    // paths that write pause.json. If state.json shows a running run with a DEAD
    // pid and a populated task graph (resumeReady), synthesize a pause-shaped
    // object so the unfinished subset can be re-dispatched through the same
    // guards/filtering below. An EMPTY graph (crashed pre/at decompose) is NOT
    // resumable here — it (correctly) falls through to the throw; the supervisor
    // restarts such runs fresh rather than --resume.
    if (
      state && state.status === 'running' && !pidAlive(state.pid) &&
      Array.isArray(state.decomposedTasks) && state.decomposedTasks.length > 0
    ) {
      pause = {
        flowId: state.flowId ?? null,
        stepId: state.lastStepId ?? 'execute',
        decomposedTasks: state.decomposedTasks,
        completedTaskIds: state.completedTaskIds ?? [],
        pid: state.pid,
        mode: 'gsd',
        ts: state.heartbeatAt ?? new Date().toISOString(),
      };
    } else {
      throw new Error(
        `runGsd: no pause.json to resume for ${featureCode}. ` +
          `Nothing to resume — run \`compose gsd ${featureCode}\` to start fresh.`,
      );
    }
  }

  // Mode guard: refuse to resume a non-gsd pause file.
  if (pause.mode && pause.mode !== 'gsd') {
    throw new Error(
      `runGsd: cannot --resume: pause.json for ${featureCode} is in ${pause.mode} mode, not gsd.`,
    );
  }

  // Ownership guard: refuse if the recorded pid is still alive. A resumable
  // pause is one whose writing process has EXITED — a live pid means another
  // run still owns this feature (mirrors `compose fix --resume`). We do not
  // make a self-pid exception: if a live process holds the pause, resuming is
  // unsafe regardless of whether that pid happens to match ours.
  if (typeof pause.pid === 'number' && pidAlive(pause.pid)) {
    throw new Error(
      `runGsd: cannot --resume: pid ${pause.pid} still owns this gsd run (process is live). ` +
        `Wait for it to exit (or remove a stale pause.json) before resuming.`,
    );
  }

  const tasks = Array.isArray(pause.decomposedTasks) ? pause.decomposedTasks : [];
  if (tasks.length === 0) {
    throw new Error(`runGsd: pause.json for ${featureCode} has no decomposedTasks to resume.`);
  }
  const completed = new Set(pause.completedTaskIds ?? []);
  const remaining = tasks
    .filter((t) => !completed.has(t.id))
    .map((t) => {
      // A completed dependency is already satisfied (its result is in the
      // blackboard); strip it from depends_on so the re-dispatched subgraph is
      // self-consistent and a remaining task does not wait on a task that will
      // never be re-dispatched (COMP-GSD-5 Codex review residual).
      if (!Array.isArray(t.depends_on) || t.depends_on.length === 0) return t;
      const deps = t.depends_on.filter((id) => !completed.has(id));
      return deps.length === t.depends_on.length ? t : { ...t, depends_on: deps };
    });
  if (remaining.length === 0) {
    // Everything already completed — nothing to re-dispatch. Treat as clean.
    throw new Error(
      `runGsd: all tasks for ${featureCode} are already completed; nothing to re-dispatch. ` +
        `Delete pause.json to finish.`,
    );
  }
  if (claim) claimResumeLock(cwd, featureCode);
  if (details === 'identity') return { graph: { tasks: remaining }, previousRunId: pause.flowId ?? null };
  if (details) {
    const verifiedCompletedTaskIds = verifiedGsdCompletions(cwd, featureCode);
    const completedTaskIds = [...new Set([...completed, ...verifiedCompletedTaskIds])];
    const removedTaskIds = tasks.filter(t => completedTaskIds.includes(t.id)).map(t => t.id);
    const removedDependencies = [];
    const filtered = tasks.filter(t => !removedTaskIds.includes(t.id)).map(t => ({ ...t, depends_on: (t.depends_on ?? []).filter(dependency => {
      if (!removedTaskIds.includes(dependency)) return true;
      removedDependencies.push({ taskId: t.id, dependency }); return false;
    }) }));
    return { graph: { tasks: filtered }, originalGraph: { tasks }, completedTaskIds, verifiedCompletedTaskIds, removedTaskIds, removedDependencies,
      indexMap: tasks.map((t, oldIndex) => ({ taskId: t.id, oldIndex, newIndex: removedTaskIds.includes(t.id) ? null : filtered.findIndex(r => r.id === t.id) })),
      previousRunId: pause.flowId ?? null };
  }
  return { tasks: remaining };
}

/**
 * Atomic ownership claim (COMP-GSD-5 Codex review, HIGH). `mkdirSync` is an
 * atomically exclusive create, so two concurrent --resume invocations cannot
 * both claim — the loser gets EEXIST and refuses.
 *
 * COMP-GSD-6: a STALE claim left by a crashed --resume is now auto-recovered.
 * The HOLDER of pause.lock writes its own pid into pause.lock/owner.json (NOT
 * pause.json.pid, which is the original crashed run's pid — always dead at
 * resume time and so useless for liveness). Takeover when that holder pid is
 * dead, OR no owner record exists and the lock-dir mtime is older than the
 * stale window. TOCTOU-safe: remove + re-attempt the atomic mkdir; a concurrent
 * winner still wins.
 */
export function claimResumeLock(cwd, featureCode) {
  const claimPath = join(gsdDir(cwd, featureCode), 'pause.lock');
  const writeOwner = () => {
    try {
      replaceFile(
        join(claimPath, 'owner.json'),
        JSON.stringify({ pid: process.pid, ts: new Date().toISOString() }, null, 2),
        { flush: true },
      );
    } catch { /* best-effort; mtime fallback still protects takeover */ }
  };
  try {
    mkdirSync(claimPath);
    writeOwner();
    return;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  // EEXIST — decide stale vs live by the lock HOLDER's own owner record.
  let holderPid = null;
  const ownerPath = join(claimPath, 'owner.json');
  if (existsSync(ownerPath)) {
    try {
      const o = JSON.parse(readFileSync(ownerPath, 'utf-8'));
      if (typeof o.pid === 'number') holderPid = o.pid;
    } catch { /* fall through to mtime */ }
  }
  let stale = false;
  if (typeof holderPid === 'number') {
    stale = !pidAlive(holderPid);
  } else {
    try {
      stale = Date.now() - statSync(claimPath).mtimeMs > RUN_LOCK_STALE_MS;
    } catch { stale = true; }
  }
  if (!stale) {
    throw new Error(
      `runGsd: a resume claim already exists for ${featureCode} ` +
        `(.compose/gsd/${featureCode}/pause.lock, pid ${holderPid ?? 'unknown'} alive). ` +
        `Another --resume may be in progress; if none is, remove that directory to clear a stale claim.`,
    );
  }
  // Atomic stale takeover (rename-aside) — a concurrent reclaimer can't delete
  // our fresh lock. If we lose the race, refuse.
  if (!takeoverStaleLock(claimPath)) {
    throw new Error(
      `runGsd: another --resume claimed ${featureCode} during stale-claim takeover; retry.`,
    );
  }
  writeOwner();
}

/**
 * COMP-GSD-4: release ONLY the resume ownership claim (pause.lock), leaving
 * pause.json intact for the next --resume. Called in runGsd's finally on every
 * exit so a budget/stuck re-halt, cumulative refusal, or pre-dispatch throw
 * never strands the lock. Idempotent (force) — a no-op when no lock was claimed.
 */
function releasePauseLock(cwd, featureCode) {
  try { rmSync(join(gsdDir(cwd, featureCode), 'pause.lock'), { recursive: true, force: true }); } catch { /* best-effort */ }
}

/**
 * COMP-GSD-4: persist the budget halt diagnostic (budget.json + budget.md, via
 * composeBudgetDiagnostic) AND the resume state (pause.json, kind:'budget').
 * Mirrors writeStuckArtifacts but carries the `budget` block instead of the
 * stuck-specific fields. decomposedTasks comes from the enriched graph so
 * --resume re-dispatches the unfinished subset without re-decomposing.
 */
function writeBudgetArtifacts(ctx, response, budgetState, axis) {
  const { cwd, featureCode } = ctx;
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString();

  const sourceTasks = ctx.lastTaskGraph?.tasks ?? response.tasks ?? [];
  const decomposedTasks = sourceTasks.map((t) => ({ ...t }));
  const completedTaskIds = collectCompletedTaskIds(cwd, featureCode);

  const { json, md } = composeBudgetDiagnostic(budgetState, { feature: featureCode, decomposedTasks, completedTaskIds, ...(axis ? { axis } : {}) });
  replaceFile(join(dir, 'budget.json'), JSON.stringify(json, null, 2) + '\n', { flush: true });
  replaceFile(join(dir, 'budget.md'), md, { flush: true });

  const pause = {
    flowId: response.runId ?? null,
    stepId: ctx.lastStepId ?? 'execute',
    kind: 'budget',
    budget: { axis: json.axis, caps: budgetState.caps ?? {}, consumed: budgetState.consumed ?? {} },
    decomposedTasks,
    completedTaskIds,
    pid: process.pid,
    mode: 'gsd',
    ts,
  };
  replaceFile(join(dir, 'pause.json'), JSON.stringify(pause, null, 2) + '\n', { flush: true });
}

/**
 * COMP-GSD-7: on a clean complete, snapshot the run's final budget actuals-vs-caps
 * to budget-final.json so the milestone report has them retroactively (a clean
 * complete writes no budget.json — only halts do). Distinct filename from the
 * halt artifact budget.json (which buildGsdQuery's precedence reads). Atomic write.
 */
export function writeBudgetFinalSnapshot(ctx, budgetState) {
  const { cwd, featureCode } = ctx;
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const decomposedTasks = (ctx.runState?.decomposedTasks ?? []).map((t) => ({ ...t }));
  const completedTaskIds = collectCompletedTaskIds(cwd, featureCode);
  const { json } = composeBudgetDiagnostic(budgetState, { feature: featureCode, decomposedTasks, completedTaskIds });
  const target = join(dir, 'budget-final.json');
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(json, null, 2) + '\n');
  renameSync(tmp, target);
}

/**
 * COMP-GSD-4: append a run's consumed usage to the cumulative ledger. Sourced
 * from the stratum budget_state.consumed ({tokens,dispatches,wall_s,dollars}).
 * No-op when budget_state is absent (un-budgeted runs).
 */
export function recordGsdUsageFromState(cwd, featureCode, budgetState, alreadyRecorded = null) {
  const consumed = budgetState?.consumed;
  if (!consumed) return;
  const engine = {
    tokens: consumed.tokens ?? 0,
    costUsd: consumed.dollars ?? 0,
    dispatches: consumed.dispatches ?? 0,
    timeMs: Math.round((consumed.wall_s ?? 0) * 1000),
  };
  // G4: the engine ledger is ground truth, but on the TS path it now INCLUDES the
  // per-invocation usage compose already recorded incrementally into the same
  // cumulative store (via recordTsAgentUsage, from the step_done envelopes). Fold
  // only the DELTA — the engine-only debits (e.g. judged predicates) not already
  // counted — so nothing is double-debited. `alreadyRecorded` is this run's
  // incremental total (ctx.recordedUsage); absent → full fold.
  const prior = alreadyRecorded ?? { tokens: 0, costUsd: 0, dispatches: 0, timeMs: 0 };
  const delta = {
    tokens: Math.max(0, engine.tokens - (prior.tokens ?? 0)),
    costUsd: Math.max(0, engine.costUsd - (prior.costUsd ?? 0)),
    dispatches: Math.max(0, engine.dispatches - (prior.dispatches ?? 0)),
    timeMs: Math.max(0, engine.timeMs - (prior.timeMs ?? 0)),
  };
  if (delta.tokens === 0 && delta.costUsd === 0 && delta.dispatches === 0 && delta.timeMs === 0) return;
  recordGsdUsage(join(cwd, '.compose'), featureCode, delta);
}

/**
 * D7(a): the exact TaskResult path a gsd execute item must write, keyed by the
 * item's task id. Single-sources the filename with the blackboard reader
 * (collectBlackboard reads .compose/gsd/<feature>/results/<taskId>.json).
 */
export function gsdTaskResultPath(featureCode, taskId) {
  return `.compose/gsd/${featureCode}/results/${taskId}.json`;
}

// runAndNormalize narrates through a progress object (debug/warn/info/toolUse/
// toolSummary/stepStart/stepDone). GSD runs headless with no cockpit, so it
// hands the consumer loop a COMPLETE no-op — a partial stub throws mid-item.
const NOOP_PROGRESS = Object.freeze({
  stepStart() {}, stepDone() {}, debug() {}, warn() {}, info() {},
  toolUse() {}, toolSummary() {},
});

/** Counts what this call did not report, and says so once per run when a limit depends on it. */
function noteUnknownUsage(ctx, usage) {
  const unknown = unknownCalls(usage);
  ctx.unknownUsage ??= { unknownCostCalls: 0, unknownTokenCalls: 0 };
  ctx.unknownUsage.unknownCostCalls += unknown.unknownCostCalls;
  ctx.unknownUsage.unknownTokenCalls += unknown.unknownTokenCalls;
  const gap = ctx.saidUnknown ? null : unknownLimitText(unknown, ctx.limits ?? {});
  if (gap) {
    ctx.saidUnknown = true;
    console.warn(`[gsd] ${gap}`);
  }
  return unknown;
}

/**
 * D2(b): debit one TS-route agent invocation's usage into the cumulative gsd
 * ledger. On the TS path the engine's flow ledger never sees compose-dispatched
 * agents, so compose accounts each dispatch itself. `usage` is the normalized
 * shape from runAndNormalize ({input_tokens, output_tokens, cost_usd,
 * duration_ms}) or the raw TS complete usage ({tokens, usd, ms}). A sum the agent left out is counted as unknown.
 */
export async function recordTsAgentUsage(ctx, usage, meta) {
  if (!ctx?.cwd || !ctx?.featureCode) return;
  const unknown = noteUnknownUsage(ctx, usage);
  usage ??= {};
  const tokens = usage.tokens ?? ((usage.input_tokens ?? 0) + (usage.output_tokens ?? 0));
  const costUsd = usage.cost_usd ?? usage.usd ?? 0;
  const timeMs = usage.duration_ms ?? usage.ms ?? 0;
  const seen = tokens !== 0 || costUsd !== 0 || timeMs !== 0 || unknown.unknownCostCalls > 0 || unknown.unknownTokenCalls > 0;
  if (seen) recordGsdUsage(join(ctx.cwd, '.compose'), ctx.featureCode, { tokens, costUsd, timeMs, dispatches: 1, ...unknown });
  // G4: remember what THIS run recorded incrementally so the terminal/budget-halt
  // fold (recordGsdUsageFromState) records only the engine-only delta, never
  // double-counting these envelope-reported invocations.
  if (seen) {
    ctx.recordedUsage ??= { tokens: 0, costUsd: 0, dispatches: 0, timeMs: 0 };
    ctx.recordedUsage.tokens += tokens;
    ctx.recordedUsage.costUsd += costUsd;
    ctx.recordedUsage.timeMs += timeMs;
    ctx.recordedUsage.dispatches += 1;
  }
  return reportUsageReceipts(ctx, usage, meta);
}

/**
 * COMP-GSD-4: write a budget refusal diagnostic when the cumulative ceiling is
 * already spent (pre-dispatch). No pause.json — nothing was dispatched, so
 * there is no run to resume; the user raises the cap or runs --reset-budget.
 */
function writeCumulativeRefusal(cwd, featureCode, chk, limits) {
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString();
  const json = { feature: featureCode, kind: 'budget', axis: 'cumulative', reason: chk.reason, usage: chk.usage, limits, ts };
  replaceFile(join(dir, 'budget.json'), JSON.stringify(json, null, 2) + '\n', { flush: true });
  const md = [
    `# GSD budget refusal — ${featureCode}`,
    '',
    `**${chk.reason}**`,
    '',
    `Cumulative usage: ${sumText(chk.usage.totalTokens, chk.usage.unknownTokenCalls, String)} tokens, ${sumText(chk.usage.totalCostUsd, chk.usage.unknownCostCalls, (v) => '$' + v.toFixed(4))}.`,
    '',
    'This feature has already spent its cumulative `gsd.budget.cumulative.*` ceiling.',
    'Raise the cap in `.compose/compose.json`, or clear the ledger:',
    '',
    '```',
    `compose gsd ${featureCode} --reset-budget`,
    '```',
    '',
  ].join('\n');
  replaceFile(join(dir, 'budget.md'), md, { flush: true });
}

/** The limit of the feature is reached between two steps: kept like a budget halt, so `--resume` goes on after a raise. */
function haltAtLimit(ctx, response) {
  const { cwd, featureCode } = ctx;
  const budgetState = budgetStateFromLedger(response.ledger, ctx.unknownUsage) ?? {};
  writeBudgetArtifacts(ctx, response, budgetState, 'limit');
  // Before the work is split into tasks there is nothing to resume: the next run starts from the beginning, like after a crash there.
  if (loadedPauseTasks(cwd, featureCode) === 0) {
    clearPauseFile(cwd, featureCode);
    writeLimitRefusal(cwd, featureCode, response.reason);
  }
  recordGsdUsageFromState(cwd, featureCode, budgetState, ctx.recordedUsage);
  emitCompletionDeltas(ctx);
  appendGsdEvent(cwd, featureCode, 'paused', { pauseKind: 'budget', axis: 'limit' });
  flushState(ctx, { status: 'budget' });
  return { status: 'budget', flowId: response.runId, axis: 'limit', reason: response.reason };
}

function loadedPauseTasks(cwd, featureCode) {
  return JSON.parse(readFileSync(join(gsdDir(cwd, featureCode), 'pause.json'), 'utf-8')).decomposedTasks.length;
}

function writeLimitRefusal(cwd, featureCode, reason) {
  const dir = gsdDir(cwd, featureCode);
  mkdirSync(dir, { recursive: true });
  const json = { feature: featureCode, kind: 'budget', axis: 'limit', reason, ts: new Date().toISOString() };
  replaceFile(join(dir, 'budget.json'), JSON.stringify(json, null, 2) + '\n', { flush: true });
  replaceFile(join(dir, 'budget.md'), `# GSD budget refusal — ${featureCode}\n\n${reason}\n`, { flush: true });
}

function clearPauseFile(cwd, featureCode) {
  const dir = gsdDir(cwd, featureCode);
  try { rmSync(join(dir, 'pause.json'), { force: true }); } catch { /* best-effort */ }
  // Release the resume ownership claim dir (COMP-GSD-5 Codex review) alongside it.
  try { rmSync(join(dir, 'pause.lock'), { recursive: true, force: true }); } catch { /* best-effort */ }
}

/** Q1: participating ordinary calls must equal the existing bare GSD dispatch. */
export function assertGsdRoutingBaseline(spec, preflight) {
  for (const flow of Object.values(spec.flows)) for (const step of flow?.steps ?? []) {
    if (!step.agent || step.fanout || step.id === 'ship_gsd') continue;
    const baseline = resolveConsumerProfile(preflight.normalized[step.id] ?? step.agent, {});
    const bare = resolveConsumerProfile(step.agent, {});
    const options = value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'profile'));
    if (canonicalRoutingJson(options(baseline)) !== canonicalRoutingJson(options(bare))) {
      routingRefuse('ROUTING_STATIC_DISPATCH_MISMATCH', `GSD ordinary profile differs from bare call: ${step.id}`);
    }
  }
}
function verifiedGsdCompletions(cwd, featureCode) {
  const results = new Map();
  const add = (id, result) => {
    if (!id || !validateTaskResult(result).ok) routingRefuse('ROUTING_CONTINUATION_AMBIGUOUS', 'Invalid completed TaskResult');
    if (results.has(id) && canonicalRoutingJson(results.get(id)) !== canonicalRoutingJson(result)) routingRefuse('ROUTING_CONTINUATION_AMBIGUOUS', 'Conflicting completion results');
    results.set(id, result);
  };
  for (const [id, result] of Object.entries(readBlackboard(featureCode, { cwd }))) add(id, result);
  const dir = join(gsdDir(cwd, featureCode), 'results');
  if (existsSync(dir)) for (const file of readdirSync(dir).filter(f => f.endsWith('.json'))) {
    let result;
    try { result = JSON.parse(readFileSync(join(dir, file), 'utf8')); }
    catch { routingRefuse('ROUTING_CONTINUATION_AMBIGUOUS', 'Unreadable completion result'); }
    add(file.slice(0, -5), result);
  }
  return [...results.keys()];
}
