import ExpandVisual from '../ExpandVisual.jsx';
/**
 * ContextPipelineDots — horizontal dot-line pipeline visualization.
 *
 * Shows lifecycle steps as connected dots with status colors.
 * Click a dot to show inline step detail below.
 *
 * Props:
 *   item        {object}  vision item; history from item.lifecycle.phaseHistory
 *   activeBuild {object}  current build state (or null)
 */
import React, { useState } from 'react';
import { PIPELINE_STATUS_COLORS } from './constants.js';
import { PIPELINE_STEPS } from '../../lib/pipeline-steps.js';
import { versionWords } from '../../../lib/work-version-words.js';
import { itemFeatureCode } from '../cockpit/focusedFeature.js';

const LIFECYCLE_STEPS = [
  { id: 'design', label: 'Design' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'execute', label: 'Execute' },
  { id: 'review', label: 'Review' },
  { id: 'coverage', label: 'Coverage' },
  { id: 'ship', label: 'Ship' },
];
const DOT_INDEX = Object.fromEntries(LIFECYCLE_STEPS.map((s, i) => [s.id, i]));
const DONE_INDEX = LIFECYCLE_STEPS.length; // past Ship: the feature is complete
// The build step's `phase` group names the dot. review and coverage are their own dots.
const GROUP_TO_DOT = { design: 'design', blueprint: 'blueprint', implementation: 'execute', ship: 'ship' };
const STEP_TO_DOT = Object.fromEntries(PIPELINE_STEPS.map(s => [
  s.id, s.id === 'review' || s.id === 'coverage' ? s.id : GROUP_TO_DOT[s.phase],
]));

/**
 * The dot index a lifecycle phase or a build step id sits on, DONE_INDEX for a
 * completed terminal, null for `killed` or an unknown id.
 * COMP-UI-AUDIT-FIXES-1 (row 19): the server records lifecycle phases
 * (explore_design, prd, blueprint, plan, execute, report, docs, ship, complete) and the
 * build reports step ids (design_gate, plan_review, ...). Both are placed through
 * PIPELINE_STEPS, the one map from a step to its group.
 */
export function dotIndexOf(id) {
  if (!id) return null;
  if (id === 'complete' || id === 'complete_backfilled') return DONE_INDEX;
  const dot = STEP_TO_DOT[id] ?? (DOT_INDEX[id] !== undefined ? id : null);
  return dot ? DOT_INDEX[dot] : null;
}

/** The recorded history: `item.lifecycle.phaseHistory`, the only place the server writes it. */
export function itemPhaseHistory(item) {
  const h = item?.lifecycle?.phaseHistory;
  return Array.isArray(h) ? h : [];
}

const entryPhase = (e) => e?.to ?? e?.phase ?? e?.step ?? null;

/**
 * Status of one dot: active | complete | backfilled | failed | skipped | pending.
 * - active: the running build for this feature is on a step of this dot, or (with no
 *   build) the feature's current recorded phase is on it.
 * - complete: the history moved past this dot; backfilled when every recorded entry on
 *   the dot came from a backfill.
 * - skipped: the history moved past a dot that has its own lifecycle phases but recorded
 *   none of them (review and coverage have no lifecycle phase, so they read complete).
 * - failed: the feature was killed while on this dot.
 */
export function getStepStatus(stepId, phaseHistory, activeBuild, featureCode) {
  const idx = DOT_INDEX[stepId];
  const buildRunsHere = Boolean(activeBuild && featureCode && activeBuild.featureCode === featureCode
      && (activeBuild.status === 'running' || activeBuild.status === 'waiting_gate'));
  if (buildRunsHere && dotIndexOf(activeBuild.currentStepId) === idx) return 'active';
  const history = Array.isArray(phaseHistory) ? phaseHistory : [];
  const last = history[history.length - 1];
  if (entryPhase(last) === 'killed') {
    const killedOn = dotIndexOf(last.from) ?? dotIndexOf(entryPhase(history[history.length - 2]));
    if (killedOn === idx) return 'failed';
  }
  const placed = history.map(e => ({ e, dot: dotIndexOf(entryPhase(e)) })).filter(p => p.dot !== null);
  if (placed.length === 0) return 'pending';
  const reached = Math.max(...placed.map(p => p.dot));
  const onDot = placed.filter(p => p.dot === idx).map(p => p.e);
  if (reached > idx) {
    if (onDot.length > 0) return onDot.every(e => e.origin === 'backfill') ? 'backfilled' : 'complete';
    return stepId === 'review' || stepId === 'coverage' ? 'complete' : 'skipped';
  }
  if (reached === idx && !buildRunsHere) return 'active';
  return 'pending';
}

/** A skipped dot is drawn like a pending one; only its detail line says skipped. */
const visualStatus = (status) => (status === 'skipped' ? 'pending' : status);

export default function ContextPipelineDots({ item, activeBuild }) {
  const [selectedStep, setSelectedStep] = useState(null);
  const phaseHistory = itemPhaseHistory(item);
  const featureCode = itemFeatureCode(item);

  return (
    <div data-visual="panel" className="p-3">
      <ExpandVisual name="Pipeline steps" />
      {/* Dot line */}
      <div className="flex items-center gap-0 mb-3">
        {LIFECYCLE_STEPS.map((step, i) => {
          const status = visualStatus(getStepStatus(step.id, phaseHistory, activeBuild, featureCode));
          const color = status === 'backfilled'
            ? 'hsl(var(--muted-foreground) / 0.45)'
            : PIPELINE_STATUS_COLORS[status];
          const isSelected = selectedStep === step.id;
          return (
            <React.Fragment key={step.id}>
              {i > 0 && (
                <div
                  className="flex-1 h-px"
                  style={{
                    background: status === 'pending'
                      ? 'hsl(var(--muted-foreground) / 0.2)'
                      : color,
                    minWidth: '8px',
                  }}
                />
              )}
              <button
                onClick={() => setSelectedStep(isSelected ? null : step.id)}
                className="relative flex flex-col items-center group"
                title={step.label}
              >
                <div
                  className={[
                    'w-3 h-3 rounded-full border-2 transition-all',
                    status === 'active' ? 'animate-pulse' : '',
                    status === 'backfilled' ? 'opacity-50' : '',
                    isSelected ? 'ring-2 ring-accent/30' : '',
                  ].join(' ')}
                  style={{
                    borderColor: color,
                    background: status === 'complete' || status === 'failed' ? color : 'transparent',
                  }}
                />
                <span className="text-[8px] text-muted-foreground mt-1 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">
                  {step.label}
                </span>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* Labels row (always visible) */}
      <div className="flex justify-between px-0.5">
        {LIFECYCLE_STEPS.map(step => {
          const status = visualStatus(getStepStatus(step.id, phaseHistory, activeBuild, featureCode));
          return (
            <span
              key={step.id}
              className="text-[8px] font-medium uppercase tracking-wider"
              style={{ color: status === 'pending' ? 'hsl(var(--muted-foreground) / 0.4)' : (status === 'backfilled' ? 'hsl(var(--muted-foreground) / 0.65)' : PIPELINE_STATUS_COLORS[status]) }}
            >
              {step.label}
            </span>
          );
        })}
      </div>

      {/* Selected step detail */}
      {selectedStep && (
        <div className="mt-3 p-2 rounded border border-border/50 bg-muted/20">
          <StepDetail stepId={selectedStep} phaseHistory={phaseHistory} activeBuild={activeBuild} featureCode={featureCode} />
        </div>
      )}
    </div>
  );
}

function StepDetail({ stepId, phaseHistory, activeBuild, featureCode }) {
  const status = getStepStatus(stepId, phaseHistory, activeBuild, featureCode);
  const idx = DOT_INDEX[stepId];
  const entry = phaseHistory?.find(p => dotIndexOf(entryPhase(p)) === idx);

  const statusColors = {
    complete: 'text-success',
    active: 'text-accent',
    failed: 'text-destructive',
    backfilled: 'text-muted-foreground',
    skipped: 'text-muted-foreground',
    pending: 'text-muted-foreground',
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-foreground capitalize">{stepId}</span>
        <span className={`text-[10px] font-medium ${statusColors[status]}`}>{status}</span>
      </div>
      {entry?.summary && (
        <p className="text-[10px] text-muted-foreground">{entry.summary}</p>
      )}
      {entry?.durationMs != null && (
        <p className="text-[10px] text-muted-foreground">
          Duration: {entry.durationMs < 1000 ? `${entry.durationMs}ms` : `${(entry.durationMs / 1000).toFixed(1)}s`}
        </p>
      )}
      {entry?.agent && (
        <p className="text-[10px] text-muted-foreground">Agent: {entry.agent}</p>
      )}
      {entry?.origin !== undefined && (
        <p className="text-[10px] text-muted-foreground">Origin: {entry.origin}</p>
      )}
      {entry && (
        <p className="text-[10px] text-muted-foreground">About {versionWords(entry.version)}</p>
      )}
      {entry?.confidence !== undefined && (
        <p className="text-[10px] text-muted-foreground">Confidence: {entry.confidence}</p>
      )}
      {status === 'active' && activeBuild && (
        <p className="text-[10px] text-accent">Running...</p>
      )}
      {status === 'pending' && (
        <p className="text-[10px] text-muted-foreground italic">Not started</p>
      )}
    </div>
  );
}
