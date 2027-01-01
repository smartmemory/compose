import React, { useEffect, useState } from 'react';
import { ArrowRight, Bot, Cpu, User, ShieldCheck, RefreshCw, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { PIPELINE_STEPS, PIPELINE_PHASE_CONFIG } from './constants.js';
import { mergePipelineSteps, recordedSteps, stepsNotKnown, isOpenBuild, isTerminalBuildStatus, endedUnfinished, LIMIT_REACHED } from '../../lib/pipeline-steps.js';
import EmptyState from './shared/EmptyState.jsx';
import TemplateSelector from './TemplateSelector.jsx';
import { wsFetch } from '../../lib/wsFetch.js';
import PairLink from '../shared/PairLink.jsx';
import { attemptOfBuild, sameWorkflowRun, stopBuild, stopQuestion } from '../../lib/stopBuild.js';
import { stopWords } from '../../mobile/components/stopWords.js';
import { useConfirm } from '../ui/DialogProvider.jsx';
import { notify } from '../cockpit/NotificationBar.jsx';
import { useVisionStore } from './useVisionStore.js';
import OtherBuilds from '../build/OtherBuilds.jsx';
import { BuildCopy } from '../build/BuildFolders.jsx';
import { buildLabel } from '../../lib/buildDisposition.js';
import { withWork } from '../../lib/buildWork.js';
import { useBuildWork } from '../../lib/useBuildWork.js';

/** How a build stands. Of one that has ended, what Past builds says: a finished run can still need a review. */
function StatusWord({ build }) {
  const { work } = useBuildWork();
  if (build.status === LIMIT_REACHED) return 'stopped at its limit';
  return isTerminalBuildStatus(build.status) ? buildLabel(withWork(build, work)) : build.status;
}

/**
 * PipelineView — Visual step diagram for the Stratum build pipeline.
 *
 * Modes:
 *   Templates — no draft, and no activeBuild or "Templates" was pressed: show TemplateSelector
 *   Draft    — pipelineDraft exists: show read-only steps with Approve/Reject
 *   Active   — activeBuild exists: existing live pipeline view
 *
 * Props:
 *   activeBuild    — from useVisionStore().activeBuild (may be null)
 *   pipelineDraft  — from useVisionStore().pipelineDraft (may be null)
 *   onSelectStep   — (stepId, target) => void — routes to ContextPanel
 *   onRefresh      — () => void
 *
 * COMP-PIPE-1-3: Pipeline authoring loop — three-mode view.
 */
export default function PipelineView({ activeBuild, pipelineDraft, onRefreshDraft, onSelectStep, onRefresh }) {
  const [selection, setSelection] = useState(null);
  const workspaceId = useVisionStore(s => s.activeBuildWorkspace);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const unreadable = useVisionStore((s) => s.pipelineDraftUnreadable);
  const [lastDraft, setLastDraft] = useState(null); // { name, outcome } of the draft answered on this page
  const [choosing, setChoosing] = useState(false); // the templates were opened over a build
  const confirm = useConfirm();
  const [stopping, setStopping] = useState(false);
  const [notStopped, setNotStopped] = useState(null); // { flowId, text, notPaired } of a stop that failed
  const hasDraft = Boolean(pipelineDraft);
  useEffect(() => { if (hasDraft) setChoosing(false); }, [hasDraft]); // chosen: after its answer the build is shown again
  const draftName = pipelineDraft?.metadata?.label || pipelineDraft?.metadata?.id || 'Pipeline';

  const handleSelect = (stepId, position, selected) => {
    const target = selected ? null : {
      ...attemptOfBuild(activeBuild), featureCode: activeBuild.featureCode, workspaceId, position, stepId,
    };
    setSelection(target);
    onSelectStep?.(target?.stepId ?? null, target);
  };

  const handleRefresh = () => {
    onRefreshDraft?.();
    if (onRefresh) onRefresh();
  };

  const handleStop = async () => {
    const shown = activeBuild;
    if (!await confirm(stopQuestion(shown.featureCode))) return;
    setStopping(true);
    setNotStopped(null);
    const answer = await stopBuild(shown);
    setStopping(false);
    if (!answer.ok) setNotStopped({ ...answer, flowId: shown.flowId });
    onRefresh?.();
  };

  // A refusal is shown in the server's own words, which say what to do. The raw reason goes to the console.
  const refused = (done, status, answer) => {
    console.error(`[PipelineView] The draft was not ${done}:`, status, answer);
    if (status === 409) return notify('Draft changed. Review the latest copy.', 'error');
    notify(answer.error || `The draft was not ${done}. It is still waiting. Refresh, then try again.`, 'error');
  };
  const noAnswer = (done, err) => {
    console.error(`[PipelineView] The draft was not ${done}:`, err);
    notify(`Compose does not answer, so it is not known whether the draft was ${done}. Check that Compose is running, refresh, then try again if the draft is still here.`, 'error');
  };

  const handleApprove = async () => {
    if (!pipelineDraft?.draftId) return;
    setApproving(true);
    try {
      const res = await wsFetch('/api/pipeline/draft/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId: pipelineDraft.draftId, revision: pipelineDraft.source?.revision }),
      });
      let answer = {};
      try { answer = await res.json(); } catch { /* an answer without a body: the status says it */ }
      if (res.ok) setLastDraft({ name: draftName, outcome: 'approved and saved' });
      if (!res.ok) refused('approved', res.status, answer);
      else if (answer.notice) notify(`${answer.notice} No run started.`, 'warn');
      else notify('Approved specification saved. No run started.', 'info');
    } catch (err) {
      noAnswer('approved', err);
    }
    onRefreshDraft?.();
    setApproving(false);
  };

  const handleReject = async () => {
    if (!pipelineDraft?.draftId) return;
    setRejecting(true);
    try {
      const res = await wsFetch('/api/pipeline/draft/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ draftId: pipelineDraft.draftId, revision: pipelineDraft.source?.revision }),
      });
      let answer = {};
      try { answer = await res.json(); } catch { /* an answer without a body: the status says it */ }
      if (res.ok) setLastDraft({ name: draftName, outcome: 'discarded' });
      if (!res.ok) refused('rejected', res.status, answer);
      else notify('Draft discarded. No run started.', 'info');
    } catch (err) {
      noAnswer('rejected', err);
    }
    onRefreshDraft?.();
    setRejecting(false);
  };

  const draftLine = lastDraft && (
    <p role="status" className="px-3 py-2 border-b border-border text-xs text-foreground">
      Draft “{lastDraft.name}” {lastDraft.outcome}. No run was started.
    </p>
  );

  const unreadableLine = unreadable && (
    <p role="alert" className="px-3 py-2 text-xs text-destructive">
      {unreadable === 'damaged'
        ? 'A draft was waiting here, but its file is damaged and cannot be shown. You can choose a template again. The damaged file is kept.'
        : 'A draft is waiting here, but Compose may not read it. Make the project folder readable, then refresh.'}
    </p>
  );

  // ── Mode: Templates — show template selector ──────────────────────────
  if (!pipelineDraft && (!activeBuild || choosing)) {
    return (
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex items-center gap-3 px-3 py-2 border-b border-border shrink-0 h-9">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Pipeline Templates
          </span>
          <div className="ml-auto flex items-center gap-2">
            {activeBuild && (
              <button
                onClick={() => setChoosing(false)}
                className="text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 rounded border border-border"
              >
                Back to the build
              </button>
            )}
            <button
              onClick={handleRefresh}
              className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 rounded border border-border"
            >
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
        </div>
        {draftLine}
        {unreadableLine}
        <OtherBuilds className="mx-3 mt-3" />
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Only builds started with Compose are shown here. A workflow run started another way does not appear.
        </p>
        <div className="flex-1 overflow-auto">
          <TemplateSelector onRefreshDraft={onRefreshDraft} />
        </div>
      </div>
    );
  }

  // ── Mode: Draft — show read-only steps with Approve/Reject ────────────
  // Draft takes priority over active build — user must resolve the draft first.
  if (pipelineDraft) {
    const draftSteps = pipelineDraft.steps || [];
    const draftMeta = pipelineDraft.metadata || {};
    return (
      <div className="flex-1 flex flex-col min-h-0">
        {/* Toolbar */}
        <div className="flex items-center gap-3 px-3 py-2 border-b border-border shrink-0 h-9">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Draft Review
          </span>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={handleReject}
              disabled={rejecting || approving}
              className={cn(
                'flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border',
                'text-red-400 border-red-500/30 hover:bg-red-500/10',
                rejecting && 'opacity-60',
              )}
            >
              <X className="w-3 h-3" /> Reject
            </button>
            <button
              onClick={handleApprove}
              disabled={approving || rejecting}
              className={cn(
                'flex items-center gap-1 text-[10px] px-2 py-0.5 rounded border',
                'text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10',
                approving && 'opacity-60',
              )}
            >
              <Check className="w-3 h-3" /> Approve
            </button>
          </div>
        </div>

        <OtherBuilds className="mx-3 mt-3" />

        {/* Draft banner */}
        <div className="mx-3 mt-3 px-3 py-2 rounded-lg border ring-1 ring-amber-500/30 border-amber-500/20 bg-amber-500/5 text-[11px]">
          <span className="text-amber-400 font-medium">Draft: {draftMeta.label || draftMeta.id || 'Pipeline'}</span>
          <span className="text-muted-foreground ml-2">
            {draftMeta.description || ''}
          </span>
          {draftMeta.category && (
            <span className="text-muted-foreground ml-2">
              · {draftMeta.category}
            </span>
          )}
        </div>

        <div className="px-3 py-2 border-b border-border text-xs text-muted-foreground">
          {pipelineDraft.source?.revision && (
            <p className="break-all font-mono" title={pipelineDraft.source.revision}>
              {pipelineDraft.source.file} · {pipelineDraft.source.revision.slice(0, 12)}
            </p>
          )}
          {draftMeta.tsCompatible === false && (
            <p className="text-amber-500">Cannot run on this engine. {draftMeta.tsIncompatibleReason}</p>
          )}
          <p>Approve saves this copy. Reject discards it. Neither starts a run.</p>
        </div>
        {/* Read-only step list */}
        <div className="flex-1 overflow-auto p-3">
          <div className="space-y-1">
            {!draftSteps.length && <p>No entry steps found. Check the source before approving.</p>}
            {draftSteps.map((step, i) => {
              const after = step.after ?? step.depends_on;
              const kind = step.gate ? 'Gate' : step.fanout ? 'Parallel' : step.set ? 'Set values' : step.evaluate ? 'Command' : step.agent ?? step.function ?? step.run;
              return (
                <details key={step.id || i} className="rounded-lg border border-border bg-card text-xs">
                  <summary className="cursor-pointer p-3 break-words">
                    <span className="mr-2 tabular-nums text-muted-foreground">{i + 1}</span>
                    <strong>{String(step.id ?? 'Unnamed step')}</strong>
                    {typeof kind === 'string' && <span className="ml-2 text-muted-foreground">{kind}</span>}
                    {after && <span className="ml-2">After {Array.isArray(after) ? after.join(', ') : String(after)}</span>}
                  </summary>
                  <pre className="px-3 pb-3 whitespace-pre-wrap break-words">{JSON.stringify(step, null, 2)}</pre>
                </details>
              );
            })}
            {pipelineDraft.spec && (
              <details className="py-2 text-xs">
                <summary className="cursor-pointer">Full draft YAML</summary>
                <pre className="mt-2 overflow-auto">{pipelineDraft.spec}</pre>
              </details>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Mode: Active — existing live pipeline view ────────────────────────
  // The record of a build stays after it ended: then no step is at work, and the last one is where it stopped.
  const ended = isTerminalBuildStatus(activeBuild?.status);
  // Its program is gone and the end of its agents was not seen (`agentsLeft`): no step goes on, and what is not known is said.
  const programGone = activeBuild?.status === 'stopping' && activeBuild.agentsLeft === true;
  const currentStepId = ended || programGone ? null : activeBuild?.currentStepId ?? null;

  // COMP-UX-2b / COMP-MOBILE-1: Use shared mergePipelineSteps for desktop/mobile parity.
  // A bug fix or a workflow of one's own has other steps: then only what it really did is shown, in one group.
  const recorded = recordedSteps(activeBuild);
  const stepSource = recorded ?? mergePipelineSteps(PIPELINE_STEPS, activeBuild?.steps ?? [], currentStepId);

  // liveStatusMap is still needed below (:261) for StepNode connector rendering
  // (raw live status, without the synthetic 'active' marker added by mergePipelineSteps).
  const liveStatusMap = Array.isArray(activeBuild?.steps)
    ? Object.fromEntries(activeBuild.steps.map(s => [s.id, s.status]))
    : {};

  // Group steps by phase
  const counted = Number.isFinite(activeBuild?.stepNum) && Number.isFinite(activeBuild?.totalSteps);
  const canStop = isOpenBuild(activeBuild?.status) || activeBuild?.status === 'stopping';
  const phaseGroups = recorded ? [{
    phase: 'recorded', config: { label: 'Steps so far', color: 'border-border' }, steps: recorded,
  }] : Object.keys(PIPELINE_PHASE_CONFIG).map(phase => ({
    phase,
    config: PIPELINE_PHASE_CONFIG[phase],
    steps: stepSource.filter(s => s.phase === phase),
  }));

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Toolbar */}
      <div className="flex items-center gap-3 px-3 py-2 border-b border-border shrink-0 h-9">
        {/* Legend */}
        <div className="flex items-center gap-2">
          <LegendChip icon={Bot} color="text-orange-400 bg-orange-500/10" label="Claude" />
          <LegendChip icon={Cpu} color="text-emerald-400 bg-emerald-500/10" label="Codex" />
          <LegendChip icon={User} color="text-slate-300 bg-slate-500/10" label="Human" />
          <LegendChip icon={ShieldCheck} color="text-amber-400 bg-amber-500/10" label="Gate" />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {activeBuild && (
            <span className="text-[10px] text-muted-foreground">
              {ended ? 'Last build' : 'Live'}: <span className="text-blue-400 font-medium">{activeBuild.featureCode}</span>
            </span>
          )}
          <button
            onClick={() => setChoosing(true)}
            className="text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 rounded border border-border"
          >
            Templates
          </button>
          <button
            onClick={handleRefresh}
            className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground px-2 py-0.5 rounded border border-border"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
      </div>

      {draftLine}
      {unreadableLine}

      {/* Live banner */}
      {activeBuild && (
        <div className="mx-3 mt-3 px-3 py-2 rounded-lg border ring-1 ring-blue-500/30 border-blue-500/20 bg-blue-500/5 text-[11px]">
          <span className="text-blue-400 font-medium">{ended ? 'Last build' : 'Active Build'}: {activeBuild.featureCode}</span>
          <span className="text-muted-foreground ml-2">
            status: <StatusWord build={activeBuild} />{counted && ` · step ${activeBuild.stepNum}/${activeBuild.totalSteps}`}
          </span>
          {currentStepId && (
            <span className="text-foreground ml-2">
              · Current: <span className="font-medium">{currentStepId}</span>
            </span>
          )}
          {activeBuild.currentStepId && (programGone || endedUnfinished(activeBuild.status)) && (
            <span className="text-foreground ml-2">
              · Stopped at: <span className="font-medium">{activeBuild.currentStepId}</span>
            </span>
          )}
          {canStop && (
            <button
              type="button"
              onClick={handleStop}
              disabled={stopping}
              className="float-right ml-2 px-2 py-0.5 rounded border border-red-500/30 text-[10px] text-red-400 hover:bg-red-500/10 disabled:opacity-60"
            >
              {stopping ? 'Stopping…' : activeBuild.status === 'stopping' ? 'Stop again' : 'Stop build'}
            </button>
          )}
          {activeBuild.status === 'stopping' && !stopping && <p className="mt-1">{stopWords('stopping', false, activeBuild.agentsLeft).note}</p>}
          {notStopped && notStopped.flowId === activeBuild.flowId && canStop && (
            <p role="alert" className="mt-1 text-destructive">{notStopped.text}{notStopped.notPaired && (
              <> <PairLink /></>
            )}</p>
          )}
          {activeBuild.status === LIMIT_REACHED && activeBuild.reason && (
            <div className="mt-1 text-foreground font-medium" data-testid="pipeline-limit-reason">{activeBuild.reason}</div>
          )}
          <BuildCopy build={activeBuild} className="mt-2" />
        </div>
      )}

      <OtherBuilds className="mx-3 mt-2" />

      {/* Phase groups */}
      <div className="flex-1 overflow-auto p-3 space-y-3">
        {recorded?.length === 0 ? <p className="text-xs text-foreground">{stepsNotKnown(activeBuild)}</p> : phaseGroups.map(({ phase, config, steps }) => (
          <div
            key={phase}
            className={cn('rounded-lg border p-3', config.color)}
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              {config.label}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {steps.length === 0 && <p className="text-xs text-muted-foreground">No step has started yet.</p>}
              {steps.map((step, i) => {
                const liveStatus = (recorded ? step.status : liveStatusMap[step.id]) ?? null;
                const isCurrent = step.id === currentStepId;
                const position = recorded ? i : null;
                const isSelected = selection?.stepId === step.id && selection?.position === position
                  && workspaceId === selection.workspaceId && sameWorkflowRun(selection, activeBuild);
                return (
                  <React.Fragment key={recorded ? i : step.id}>
                    <StepNode
                      step={step}
                      liveStatus={liveStatus}
                      isCurrent={isCurrent}
                      isSelected={isSelected}
                      onClick={() => handleSelect(step.id, position, isSelected)}
                    />
                    {i < steps.length - 1 && (
                      <ArrowRight className="h-3 w-3 self-center text-muted-foreground/40" />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StepNode({ step, liveStatus, isCurrent, isSelected, onClick }) {
  const Icon = step.hasGate ? ShieldCheck
             : step.agent === 'claude' ? Bot
             : step.agent === 'codex'  ? Cpu
             : User;

  const statusRing = {
    active:  'border-blue-500/80  bg-blue-500/10',
    done:    'border-emerald-500/50 bg-emerald-500/5',
    failed:  'border-red-500/60   bg-red-500/10',
    pending: 'border-slate-800/60  bg-card',
  }[liveStatus] ?? 'border-slate-800/40 bg-card';

  return (
    <button
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-left transition-all min-w-[120px]',
        isSelected ? 'border-accent/80 bg-accent/10' : statusRing,
        step.hasGate && !liveStatus && 'border-amber-500/30 bg-amber-500/5',
        isCurrent && 'ring-1 ring-blue-400/40',
      )}
    >
      <div className={cn(
        'w-5 h-5 rounded flex items-center justify-center shrink-0',
        step.hasGate        ? 'bg-amber-500/15 text-amber-400'
          : step.agent === 'claude' ? 'bg-orange-500/15 text-orange-400'
          : step.agent === 'codex'  ? 'bg-emerald-500/15 text-emerald-400'
          : 'bg-slate-500/15 text-slate-400'
      )}>
        <Icon className="w-3 h-3" />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] font-medium text-foreground truncate leading-tight">{step.name}</p>
        {liveStatus && (
          <p className="text-[8px] text-muted-foreground capitalize">{liveStatus}</p>
        )}
      </div>
    </button>
  );
}

function LegendChip({ icon: Icon, color, label }) {
  return (
    <div className={cn('flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px]', color)}>
      <Icon className="w-3 h-3" />
      <span>{label}</span>
    </div>
  );
}
