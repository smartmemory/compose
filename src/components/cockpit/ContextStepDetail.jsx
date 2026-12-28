/**
 * ContextStepDetail — shows build step detail inside the cockpit ContextPanel.
 *
 * Data source: subscribes to useVisionStore for activeBuild + iterationStates
 * (replaces the prior one-shot self-fetch on stepId change).
 * The existing 5s build-state poller in useVisionStore drives updates.
 *
 * Also shows all steps with per-step token/cost breakdown (COMP-OBS-COST).
 *
 * COMP-OBS-GATES: renders a tier pipeline visualization when tier data
 * is available from build-stream events.
 *
 * COMP-OBS-STEPDETAIL: adds three new sections:
 *   - Retries summary (step.retries)
 *   - Postcondition violations (step.violations — lifted + labeled)
 *   - Live counters (iterationStates × budget snapshot)
 *
 * Props:
 *   stepId      {string}   the build step ID to display
 *   tierEvents  {Array}    optional array of gate_tier_result/gate_tier_summary events
 *   healthEvents {Array}   optional array of health_score events
 */
import React, { useState, useEffect, useMemo } from 'react';
import { useVisionStore } from '../vision/useVisionStore.js';
import { useShallow } from 'zustand/react/shallow';
import { wsFetch } from '../../lib/wsFetch.js';
import { PIPELINE_STEPS, mergePipelineSteps, recordedSteps, isOpenBuild } from '../../lib/pipeline-steps.js';
import { sameWorkflowRun } from '../../lib/stopBuild.js';
import { pendingFlowGate } from './notify/gatePublishers.js';
import { formatCost as sharedFormatCost } from '../../lib/format-cost.js';
import {
  selectRetriesSummary,
  selectViolations,
  findLoopForStep,
  selectLiveCounters,
} from './stepDetailLogic.js';

/**
 * Format USD cost for display.
 * @param {number} cost
 * @returns {string}
 */
// COMP-COST-OWNER S2: this is the surface that rendered an UNKNOWN cost as '$0.00',
// an affirmative claim of a measured zero. It now shows '—' for unknown and keeps
// '$0.00' for a cost that really was zero.
const formatCost = (cost) => sharedFormatCost(cost, { digits: 4 });

// ---------------------------------------------------------------------------
// COMP-OBS-GATES: Tier pipeline constants
// ---------------------------------------------------------------------------

const ALL_TIERS = [
  { id: 'T0', name: 'schema', label: 'T0' },
  { id: 'T1', name: 'lint',   label: 'T1' },
  { id: 'T2', name: 'tests',  label: 'T2' },
  { id: 'T3', name: 'review', label: 'T3' },
  { id: 'T4', name: 'codex',  label: 'T4' },
];

/**
 * TierPipeline — renders a horizontal dot-chain showing tier pass/fail/skipped status.
 */
function TierPipeline({ tierMap, tierSummary }) {
  const [expanded, setExpanded] = useState(null);
  const toggle = (tierId) => setExpanded(prev => prev === tierId ? null : tierId);

  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">
        Tier Pipeline
      </p>
      <div className="flex items-center gap-1.5">
        {ALL_TIERS.map((tier, i) => {
          const result = tierMap[tier.id];
          const skipped = tierSummary?.tiersSkipped?.includes(tier.id);

          let dotColor, title;
          if (skipped) {
            dotColor = 'bg-muted-foreground/40';
            title = `${tier.id} (${tier.name}): skipped`;
          } else if (result === true) {
            dotColor = 'bg-success';
            title = `${tier.id} (${tier.name}): passed`;
          } else if (result === false) {
            dotColor = 'bg-destructive';
            title = `${tier.id} (${tier.name}): failed`;
          } else {
            dotColor = 'bg-muted-foreground/20';
            title = `${tier.id} (${tier.name}): not run`;
          }

          return (
            <React.Fragment key={tier.id}>
              {i > 0 && (
                <div className="h-px w-3 bg-muted-foreground/20 shrink-0" />
              )}
              <button
                className="flex flex-col items-center gap-0.5 group"
                onClick={() => toggle(tier.id)}
                title={title}
              >
                <div className={`w-2.5 h-2.5 rounded-full transition-all group-hover:scale-125 ${dotColor} ${expanded === tier.id ? 'ring-1 ring-foreground/40' : ''}`} />
                <span className="text-[8px] text-muted-foreground leading-none">{tier.label}</span>
              </button>
            </React.Fragment>
          );
        })}
        {tierSummary?.costSaved > 0 && (
          <span className="ml-2 text-[9px] text-success/80">
            saved ~${tierSummary.costSaved.toFixed(2)}
          </span>
        )}
      </div>
      {expanded && (
        <div className="mt-1.5 px-2 py-1 rounded bg-muted/20 text-[9px] text-muted-foreground">
          {(() => {
            const result = tierMap[expanded];
            const skipped = tierSummary?.tiersSkipped?.includes(expanded);
            const tierInfo = ALL_TIERS.find(t => t.id === expanded);
            if (skipped) return `${expanded} (${tierInfo?.name}): skipped — short-circuited by earlier failure`;
            if (result === true) return `${expanded} (${tierInfo?.name}): passed`;
            if (result === false) return `${expanded} (${tierInfo?.name}): failed`;
            return `${expanded} (${tierInfo?.name}): not run this build`;
          })()}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// COMP-HEALTH: Health score color helpers
// ---------------------------------------------------------------------------

function healthScoreColor(score) {
  if (score >= 80) return 'text-success';
  if (score >= 60) return 'text-amber-400';
  return 'text-destructive';
}

function trendArrow(direction) {
  if (direction === 'improving') return '↑';
  if (direction === 'declining') return '↓';
  return '→';
}

const DIMENSION_LABELS = {
  test_coverage:       'Tests',
  review_findings:     'Review',
  contract_compliance: 'Contracts',
  runtime_errors:      'Runtime',
  doc_freshness:       'Docs',
  plan_completion:     'Plan',
};

// ---------------------------------------------------------------------------
// COMP-OBS-STEPDETAIL: LiveCounters section
// ---------------------------------------------------------------------------

/**
 * Format elapsed ms compactly: "1:23" (m:ss) or "45s" for under a minute.
 */
function formatElapsedMs(ms) {
  if (ms == null) return '—';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * LiveCounters — renders "attempt N/M · elapsed / timeout · cumulative used/max"
 * per-second tick mounted while the loop is running.
 */
function LiveCounters({ loopState, budget }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!loopState || loopState.status !== 'running') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [loopState]);

  const counters = selectLiveCounters(loopState, budget, now);
  if (!counters) return null;

  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
        Live Counters
      </p>
      <div className="space-y-0.5 text-[10px]">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-foreground font-mono font-medium">
            attempt {counters.count}/{counters.maxIterations ?? '?'}
          </span>
          <span className="text-muted-foreground">·</span>
          <span className="text-foreground font-mono">
            {formatElapsedMs(counters.elapsedMs)}
            {counters.timeoutMs != null && (
              <span className="text-muted-foreground"> / {formatElapsedMs(counters.timeoutMs)}</span>
            )}
          </span>
          {counters.usedIterations != null && counters.maxTotal != null && (
            <>
              <span className="text-muted-foreground">·</span>
              <span className="text-foreground font-mono">
                cumulative {counters.usedIterations}/{counters.maxTotal}
              </span>
            </>
          )}
        </div>
        <div className="text-muted-foreground/70 text-[9px]">
          loop: {counters.loopType}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

function selectedBuild(state, target) {
  if (!target) return state.activeBuild;
  if (target.workspaceId !== state.activeBuildWorkspace) return null;
  return [state.activeBuild, ...(state.otherBuilds ?? [])].find(build => sameWorkflowRun(target, build)) ?? null;
}

/** Use the diagram's projection. The current step is not yet in the history. */
function selectStep(build, stepId, position) {
  if (!build) return null;
  const recorded = recordedSteps(build);
  if (recorded && Number.isInteger(position)) {
    const picked = recorded[position];
    return picked?.id === stepId ? picked : null;
  }
  const history = build.steps ?? [];
  const current = isOpenBuild(build.status) ? build.currentStepId : null;
  const steps = recorded ?? mergePipelineSteps(PIPELINE_STEPS, history, current);
  return steps.findLast(step => step.id === stepId) ?? history.findLast(step => step.step_id === stepId);
}

export default function ContextStepDetail({ stepId, target, onOpenApproval, ...events }) {
  // COMP-OBS-STEPDETAIL: subscribe to store for activeBuild + iterationStates
  // (replaces prior self-fetch — the 5s poller in useVisionStore drives updates)
  const { activeBuild, iterationStates, gate, parallel } = useVisionStore(useShallow(s => {
    const build = selectedBuild(s, target);
    return {
      activeBuild: build, iterationStates: s.iterationStates, parallel: Boolean(s.otherBuilds?.length),
      gate: build?.currentStepId === stepId && isOpenBuild(build.status)
        ? pendingFlowGate(s, s.activeBuildWorkspace, build.flowId, stepId) : null,
    };
  }));
  const tierEvents = events.tierEvents ?? activeBuild?.tierEvents;
  const capabilityEvents = events.capabilityEvents ?? activeBuild?.capabilityEvents;
  const healthEvents = events.healthEvents ?? activeBuild?.healthEvents;
  const [missingApproval, setMissingApproval] = useState(null);

  const [costSortAsc, setCostSortAsc] = useState(false);

  // COMP-OBS-STEPDETAIL: budget state — fetched once on featureCode change
  const [budget, setBudget] = useState(null);
  const featureCode = activeBuild?.featureCode ?? null;
  const workspaceId = target?.workspaceId;

  useEffect(() => {
    setBudget(null);
    if (!featureCode) return;
    const request = new AbortController();
    wsFetch(`/api/lifecycle/budget?featureCode=${encodeURIComponent(featureCode)}`, { signal: request.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!request.signal.aborted) setBudget(data); })
      .catch(() => {}); // budget is best-effort
    return () => request.abort();
  }, [featureCode, workspaceId]);

  // Derive step from activeBuild
  const step = useMemo(() => selectStep(activeBuild, stepId, target?.position), [activeBuild, stepId, target?.position]);
  const allSteps = activeBuild?.steps ?? [];
  const waiting = gate && (!Number.isInteger(target?.position) || target.position === recordedSteps(activeBuild)?.findLastIndex(s => s.id === stepId));

  // COMP-HEALTH: derive latest health score from stream events
  const healthScore = useMemo(() => {
    if (typeof activeBuild?.health_score === 'number') return {
      score: activeBuild.health_score, breakdown: activeBuild.health_breakdown, missing: activeBuild.health_missing,
    };
    if (!healthEvents || healthEvents.length === 0) return null;
    for (let i = healthEvents.length - 1; i >= 0; i--) {
      const ev = healthEvents[i];
      if (ev.subtype === 'health_score' && typeof ev.score === 'number') return ev;
    }
    return null;
  }, [healthEvents, activeBuild]);

  // COMP-OBS-GATES: derive tier state from stream events passed via props
  const { tierMap, tierSummary } = useMemo(() => {
    if (!tierEvents || tierEvents.length === 0) return { tierMap: {}, tierSummary: null };
    const map = {};
    let summary = null;
    for (const ev of tierEvents) {
      if (ev.subtype === 'gate_tier_result') map[ev.tierId] = ev.passed;
      else if (ev.subtype === 'gate_tier_summary') summary = ev;
    }
    return { tierMap: map, tierSummary: summary };
  }, [tierEvents]);

  const hasTierData = Object.keys(tierMap).length > 0 || tierSummary !== null;

  // COMP-OBS-COST: compute sorted step cost table
  const stepsWithCost = useMemo(() => {
    const withCost = allSteps.filter(s => s.cost_usd != null);
    if (withCost.length === 0) return [];
    return [...withCost].sort((a, b) =>
      costSortAsc ? (a.cost_usd ?? 0) - (b.cost_usd ?? 0) : (b.cost_usd ?? 0) - (a.cost_usd ?? 0)
    );
  }, [allSteps, costSortAsc]);

  const mostExpensiveStepId = stepsWithCost.length > 0 ? stepsWithCost[0].id : null;

  // COMP-OBS-STEPDETAIL: derive new section data
  const retriesSummary = useMemo(() => selectRetriesSummary(step), [step]);
  const violations = useMemo(() => selectViolations(step), [step]);
  const loopState = useMemo(() => {
    const match = findLoopForStep(iterationStates, stepId);
    if (match?.flowId) return match.flowId === activeBuild?.flowId ? match : null;
    return parallel ? null : match;
  }, [iterationStates, stepId, activeBuild?.flowId, parallel]);

  // COMP-AGENT-CAPS-5: bucket capability findings for this step by severity
  const capabilityBuckets = useMemo(() => {
    if (!capabilityEvents || capabilityEvents.length === 0) return null;
    const forStep = capabilityEvents.filter(e => e.stepId === stepId);
    if (forStep.length === 0) return null;
    const hardViolations = forStep.filter(e => e.severity === 'violation').length;
    const warnings = forStep.filter(e => e.severity === 'warning').length;
    return { total: forStep.length, hardViolations, warnings };
  }, [capabilityEvents, stepId]);

  // ── Render ────────────────────────────────────────────────────────────────

  if (!step) {
    return (
      <div className="p-3 text-[11px] text-muted-foreground italic">
        {target ? `This step of ${target.featureCode} is no longer in Live builds. Check Past builds for this run.`
          : `Step “${stepId}” not found in active build.`}
      </div>
    );
  }

  const statusColors = {
    done: 'text-success',
    running: 'text-accent',
    failed: 'text-destructive',
    pending: 'text-muted-foreground',
    skipped: 'text-muted-foreground',
  };

  return (
    <div className="p-3 space-y-3">
      {/* Header */}
      <div>
        <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
          Build Step{target?.featureCode && ` · ${target.featureCode}`}
        </p>
        <p className="text-sm font-semibold text-foreground font-mono">
          {step.id || step.step_id}
        </p>
      </div>

      {/* Status */}
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-muted-foreground">Status:</span>
        <span className={`text-xs font-medium ${statusColors[step.status] || 'text-foreground'}`}>
          {waiting ? 'Waiting for approval' : step.status === 'active' ? 'running' : step.status || 'Not started'}
        </span>
      </div>

      {waiting && onOpenApproval && (
        <div>
          <button type="button" className="rounded border border-border px-2 py-1 text-xs hover:bg-muted"
            onClick={() => setMissingApproval(onOpenApproval(activeBuild.flowId, stepId) === false ? gate.id : null)}>
            Review approval
          </button>
          {missingApproval === gate.id && <p role="status" className="text-xs">This approval changed. Check Alerts for the latest question.</p>}
        </div>
      )}

      {/* COMP-OBS-STEPDETAIL: Retries section — hidden when zero/absent */}
      {retriesSummary && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-amber-400/80 mb-1">
            Retries
          </p>
          <p className="text-xs text-amber-400">
            Retried {retriesSummary.count} {retriesSummary.count === 1 ? 'time' : 'times'}
          </p>
          {retriesSummary.isArray && retriesSummary.items.length > 0 && (
            <div className="mt-1 space-y-0.5">
              {retriesSummary.items.map((attempt, i) => (
                <div key={i} className="text-[10px] text-muted-foreground pl-2">
                  #{i + 1}{attempt.reason ? `: ${attempt.reason}` : ''}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Duration */}
      {step.durationMs != null && (
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">Duration:</span>
          <span className="text-xs text-foreground">
            {step.durationMs < 1000 ? `${step.durationMs}ms` : step.durationMs < 60000 ? `${(step.durationMs / 1000).toFixed(1)}s` : `${(step.durationMs / 60000).toFixed(1)}m`}
          </span>
        </div>
      )}

      {/* Summary */}
      {step.summary && (
        <div>
          <span className="text-[10px] text-muted-foreground">Summary:</span>
          <p className="text-xs text-foreground mt-0.5">{step.summary}</p>
        </div>
      )}

      {/* Artifact */}
      {step.artifact && (
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">Artifact:</span>
          <span className="text-xs text-foreground font-mono truncate">{step.artifact}</span>
        </div>
      )}

      {/* Agent type */}
      {step.agent && (
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">Agent:</span>
          <span className="text-xs text-foreground font-mono">{step.agent}</span>
        </div>
      )}

      {/* Files changed */}
      {step.filesChanged && step.filesChanged.length > 0 && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
            Files Changed ({step.filesChanged.length})
          </p>
          <div className="space-y-0.5 max-h-32 overflow-y-auto">
            {step.filesChanged.map((f, i) => (
              <p key={i} className="text-[10px] text-foreground font-mono truncate">{f}</p>
            ))}
          </div>
        </div>
      )}

      {/* Per-step token/cost data */}
      {(step.input_tokens > 0 || step.output_tokens > 0 || step.cost_usd > 0) && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1">
            Tokens &amp; Cost
          </p>
          <div className="grid grid-cols-3 gap-1 text-[10px]">
            <span className="text-muted-foreground">Input</span>
            <span className="text-muted-foreground">Output</span>
            <span className="text-muted-foreground">Cost</span>
            <span className="text-foreground font-mono">{(step.input_tokens ?? 0).toLocaleString()}</span>
            <span className="text-foreground font-mono">{(step.output_tokens ?? 0).toLocaleString()}</span>
            <span className="text-foreground font-mono">{formatCost(step.cost_usd)}</span>
          </div>
        </div>
      )}

      {/* COMP-OBS-GATES: Tier pipeline visualization */}
      {hasTierData && (
        <div>
          <TierPipeline tierMap={tierMap} tierSummary={tierSummary} />
        </div>
      )}

      {/* COMP-OBS-STEPDETAIL: Postcondition violations — lifted into labeled section */}
      {violations.length > 0 && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-destructive mb-1">
            Postcondition Violations
          </p>
          <div className="space-y-0.5">
            {violations.map((v, i) => (
              <div key={i} className="flex items-start gap-2 px-2 py-1 rounded bg-destructive/10">
                <div className="w-1.5 h-1.5 rounded-full shrink-0 mt-1" style={{ background: 'hsl(var(--destructive))' }} />
                <span className="text-[10px] text-destructive leading-relaxed">
                  {typeof v === 'string' ? v : v.message || JSON.stringify(v)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* COMP-AGENT-CAPS-5: Capability findings — bucketed by severity */}
      {capabilityBuckets && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-amber-400/80 mb-1">
            Capability Findings
          </p>
          <p className="text-xs text-amber-400">
            {capabilityBuckets.total} {capabilityBuckets.total === 1 ? 'finding' : 'findings'}
            {' '}({capabilityBuckets.hardViolations} {capabilityBuckets.hardViolations === 1 ? 'violation' : 'violations'},{' '}
            {capabilityBuckets.warnings} {capabilityBuckets.warnings === 1 ? 'warning' : 'warnings'})
          </p>
        </div>
      )}

      {/* COMP-OBS-STEPDETAIL: Live counters — gated on running iteration for this step */}
      {loopState?.status === 'running' && (
        <LiveCounters loopState={loopState} budget={budget} />
      )}

      {/* COMP-HEALTH: Build health score panel */}
      {healthScore != null && (
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground mb-1.5">
            Health Score
          </p>
          <div className="flex items-baseline gap-2 mb-2">
            <span className={`text-2xl font-bold font-mono tabular-nums ${healthScoreColor(healthScore.score)}`}>
              {healthScore.score}
            </span>
            <span className="text-[10px] text-muted-foreground">/100</span>
            {healthScore.trend && (
              <span className={`text-sm font-mono ${healthScoreColor(healthScore.score)}`}>
                {trendArrow(healthScore.trend.direction)}
                {healthScore.trend.delta != null && (
                  <span className="text-[10px] ml-0.5">
                    {healthScore.trend.delta > 0 ? '+' : ''}{Math.round(healthScore.trend.delta)}
                  </span>
                )}
              </span>
            )}
          </div>
          {healthScore.breakdown && Object.keys(healthScore.breakdown).length > 0 && (
            <div className="space-y-1">
              {Object.entries(healthScore.breakdown).map(([dim, dimScore]) => (
                <div key={dim} className="flex items-center gap-2">
                  <span className="text-[9px] text-muted-foreground w-16 shrink-0">
                    {DIMENSION_LABELS[dim] ?? dim}
                  </span>
                  <div className="flex-1 h-1.5 rounded-full bg-muted-foreground/20 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${dimScore >= 80 ? 'bg-success' : dimScore >= 60 ? 'bg-amber-400' : 'bg-destructive'}`}
                      style={{ width: `${dimScore}%` }}
                    />
                  </div>
                  <span className={`text-[9px] font-mono w-6 text-right ${healthScoreColor(dimScore)}`}>
                    {dimScore}
                  </span>
                </div>
              ))}
              {healthScore.missing && healthScore.missing.length > 0 && (
                <p className="text-[9px] text-muted-foreground/60 mt-0.5">
                  No data: {healthScore.missing.map(d => DIMENSION_LABELS[d] ?? d).join(', ')}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* COMP-OBS-COST: Per-step cost breakdown table (all steps) */}
      {stepsWithCost.length > 1 && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Build Cost Breakdown
            </p>
            <button
              className="text-[9px] text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setCostSortAsc(a => !a)}
            >
              {costSortAsc ? 'cost asc' : 'cost desc'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[10px] border-collapse">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="text-left pr-2 pb-0.5 font-medium">Step</th>
                  <th className="text-right pr-2 pb-0.5 font-medium">In</th>
                  <th className="text-right pr-2 pb-0.5 font-medium">Out</th>
                  <th className="text-right pb-0.5 font-medium">Cost</th>
                  <th className="text-right pb-0.5 pl-2 font-medium">Dur</th>
                </tr>
              </thead>
              <tbody>
                {stepsWithCost.map((s) => {
                  const isExpensive = s.id === mostExpensiveStepId;
                  const isCurrent = s.id === stepId;
                  const dur = s.durationMs != null
                    ? s.durationMs < 1000 ? `${s.durationMs}ms`
                      : s.durationMs < 60000 ? `${(s.durationMs / 1000).toFixed(1)}s`
                      : `${(s.durationMs / 60000).toFixed(1)}m`
                    : '—';
                  return (
                    <tr
                      key={s.id}
                      className={`${isExpensive ? 'text-amber-400' : 'text-foreground'} ${isCurrent ? 'font-semibold' : ''}`}
                    >
                      <td className="pr-2 py-0.5 font-mono truncate max-w-[80px]">{s.id}</td>
                      <td className="text-right pr-2 py-0.5 font-mono">{((s.input_tokens ?? 0) / 1000).toFixed(1)}k</td>
                      <td className="text-right pr-2 py-0.5 font-mono">{((s.output_tokens ?? 0) / 1000).toFixed(1)}k</td>
                      <td className="text-right py-0.5 font-mono">{formatCost(s.cost_usd)}</td>
                      <td className="text-right pl-2 py-0.5 text-muted-foreground">{dur}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
