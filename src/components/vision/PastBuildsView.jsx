import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, History, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import RelativeTime from './shared/RelativeTime.jsx';
import EmptyState from './shared/EmptyState.jsx';
import { useRoomFocus } from '../cockpit/roomFocus.js';
import { RetryHandoff } from '../build/RetryHandoff.jsx';
import { AttemptSteps, RunCost } from '../build/AttemptSteps.jsx';
import { useBuildReview, buildOutcome } from '../build/BuildReview.jsx';
import { startBuild } from '../../lib/startBuild.js';
import { buildDisposition, buildLabel } from '../../lib/buildDisposition.js';
import { settled, useStartReceipts } from '../../lib/startReceipts.js';
import { StartReceipts } from '../LaunchRecovery.jsx';
import { notify } from '../cockpit/NotificationBar.jsx';
import useKeptFilter from '../../lib/useKeptFilter.js';
import { attemptKey, canOpenRun, openRun, runButton } from '../build/attemptRun.js';
import { useNavigation } from '../../lib/navigation.jsx';
import { failureWords } from '../../lib/buildFailure.js';
import { builtSteps, costSummary } from '../../lib/format-cost.js';
import { damagedBuildsWords, notLoadedWords } from '../../lib/sourceWords.js';
import { unprotectedWords, withWork } from '../../lib/buildWork.js';
import { useBuildWork } from '../../lib/useBuildWork.js';
import BuildFolders, { CopyLine } from '../build/BuildFolders.jsx';

/**
 * PastBuildsView — COMP-COCKPIT-3 run history / past builds.
 *
 * Mirrors SessionsView's toolbar + list + empty-state layout, and like
 * SessionsView it is prop-driven (App reads buildHistory from the store and
 * triggers the fetch when the view opens). The build-history log is forward-
 * only — records are written after each build goes terminal, so the empty
 * state is honest until the first archived run.
 *
 * Props:
 *   builds       — from useVisionStore().buildHistory (most-recent-first)
 *   items        — from useVisionStore().items (for feature-code → item lookup)
 *   onSelectItem — (itemId) => void
 */

const STATUS_COLORS = {
  review: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
  complete: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
  failed: 'bg-red-500/15 text-red-400 border border-red-500/30',
  aborted: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
  interrupted: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
  killed: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
};

const NONE = [];

function formatDuration(ms) {
  if (typeof ms !== 'number' || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}


export default function PastBuildsView({ builds: recorded = NONE, loading = false, error, damaged = 0, items = [], onSelectItem, featureFilter = null, onRefresh }) {
  const [target, select] = useState(null);
  useRoomFocus('build-history', focus => { if (focus.kind === 'retry-review') select(focus); });
  // The attempt a run was opened from, held until the person acts here: the history is read again on return.
  const [returned, setReturned] = useState(null);
  useRoomFocus('context-origin', focus => { if (focus.kind === 'attempt') setReturned(focus); });
  const movedOn = () => { if (returned) setReturned(null); };
  // COMP-AUDIT-17: the focus chip pre-fills the feature search box; the user can still edit it.
  const [search, setSearch] = useKeptFilter(['past builds', 'search', featureFilter || ''], featureFilter || '');
  const [statusFilter, setStatusFilter] = useKeptFilter(['past builds', 'status'], 'all');
  // The attempt last opened, for this tab and project: a reload, or Back from another app, shows it open again.
  const [openAttempt, setOpenAttempt] = useKeptFilter(['past builds', 'attempt']);

  // A run that ended well while its work still waits in its own copy is not listed as complete.
  const { work } = useBuildWork();
  const builds = useMemo(() => recorded.map((build) => withWork(build, work)), [recorded, work]);
  const { rows: starts } = useStartReceipts();
  // A start that has ended is a new row here. Until the list is read again, the row before it would still offer its retry.
  const over = starts.filter(settled).map(row => row.request).join(' ');
  const reread = useRef(onRefresh);
  reread.current = onRefresh;
  useEffect(() => { if (over) reread.current?.(); }, [over]);
  const filtered = useMemo(() => {
    let result = builds;
    if (statusFilter !== 'all') {
      result = result.filter(b => buildDisposition(b) === statusFilter);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(b => (b.featureCode || '').toLowerCase().includes(q));
    }
    return result;
  }, [builds, search, statusFilter]);

  const latest = useMemo(() => new Map([...builds].reverse().map(b => [b.featureCode, b])), [builds]);

  const retriedBy = (build) => builds.find(b => b.featureCode === build.featureCode && b.retryOf?.completedAt === build.completedAt
    && (b.retryOf.flowId ?? null) === (build.flowId ?? null));

  if (target) return <RetryHandoff target={target} close={() => select(null)}>
    {row => <>
      <StartReceipts rows={starts} className="p-3 border-b border-border" />
      <BuildRow build={withWork(row, work)} latest reviewOnOpen items={items} onSelectItem={onSelectItem}
        onRefresh={() => { select(null); onRefresh?.(); }} />
    </>}
  </RetryHandoff>;

  return (
    <div className="flex-1 flex flex-col min-h-0" onPointerDownCapture={movedOn} onKeyDownCapture={movedOn}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border shrink-0">
        <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
          <History className="h-3 w-3" />
          <span>Past builds</span>
        </div>

        <div className="h-4 w-px bg-border" />

        {/* Search */}
        <div className="relative">
          <Search className="absolute left-1.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
          <input
            type="text"
            aria-label="Search build history" placeholder="Search feature…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="text-xs pl-5 pr-2 py-0.5 h-6 rounded bg-muted text-foreground border border-border w-36"
          />
        </div>

        {/* Status filter */}
        <select
          aria-label="Build status" value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="text-xs px-1.5 py-0.5 h-6 rounded bg-muted text-foreground border border-border cursor-pointer"
        >
          <option value="all">All status</option>
          {['complete', 'review', 'failed', 'aborted', 'interrupted', 'killed'].map(s => (
            <option key={s} value={s}>{s === 'review' ? 'needs review' : s}</option>
          ))}
        </select>

        <span className="ml-auto text-[10px] text-muted-foreground">
          {filtered.length}/{builds.length}
        </span>
      </div>

      {/* Build list */}
      <div className="flex-1 overflow-auto">
        <StartReceipts rows={starts} className="p-3 border-b border-border" />
        <BuildFolders className="border-b border-border p-3" search={search} after={recorded.length + ' ' + recorded[0]?.completedAt} />
        {loading && <p role="status" className="p-4 text-sm text-muted-foreground">Loading build history…</p>}
        {!loading && error && <p role="alert" className="p-4 text-sm text-destructive">{notLoadedWords('Could not load build history.', error)}{' '}
          {onRefresh && <button type="button" className="underline" onClick={() => onRefresh()}>Try again</button>}</p>}
        {!loading && !error && damaged > 0 && <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {damagedBuildsWords(damaged)}
        </p>}
        {!loading && !error && filtered.length === 0 && !(damaged > 0 && builds.length === 0) && (
          <EmptyState
            icon={History}
            title={builds.length > 0 ? 'No build matches' : 'No past builds yet'}
            description={builds.length > 0 ? 'Change the search or the status to see the other builds.' : "Only builds started with Compose are shown here, once they have ended. A workflow run started another way does not appear."}
            className="py-8"
          />
        )}
        {!loading && !error && filtered.map((build, i) => (
          <BuildRow
            key={`${build.featureCode}-${build.completedAt}-${i}`}
            build={build}
            onRefresh={onRefresh}
            latest={latest.get(build.featureCode) === build}
            retriedBy={retriedBy(build)}
            items={items}
            onSelectItem={onSelectItem}
            reopen={openAttempt === attemptKey(build)}
            onToggleAttempt={(open) => { if (open) setOpenAttempt(attemptKey(build)); else if (openAttempt === attemptKey(build)) setOpenAttempt(''); }}
            returnedRun={returned && attemptKey(returned) === attemptKey(build) ? returned.run : null}
          />
        ))}
      </div>
    </div>
  );
}

function BuildRow({ build, items, onSelectItem, latest, retriedBy, onRefresh, reviewOnOpen = false, returnedRun = null, reopen = false, onToggleAttempt }) {
  const nav = useNavigation();
  const root = useRef(null);
  useEffect(() => {
    const button = returnedRun && runButton(root.current, returnedRun);
    if (!button) return;
    button.closest('details').open = true;
    button.focus();
  }, [returnedRun]);
  const attempt = useRef(null);
  useEffect(() => {
    if (!reopen || attempt.current.open) return;
    attempt.current.open = true;
    attempt.current.scrollIntoView({ block: 'nearest' });
  }, [reopen]);
  // Back from Stratum lands on this attempt again (App's popstate files the focus for this view).
  const leaveFor = (run) => {
    nav.rememberRoom?.('context-origin', { kind: 'attempt', featureCode: build.featureCode,
      completedAt: build.completedAt, flowId: build.flowId ?? null, run });
    openRun(nav, run);
  };
  const featureItem = build.featureCode
    ? items.find(i => i.featureCode === build.featureCode || i.feature_code === build.featureCode || i.lifecycle?.featureCode === build.featureCode)
    : null;
  const statusCls = STATUS_COLORS[buildDisposition(build)] || STATUS_COLORS.killed;
  const cost = costSummary(build.cost_usd, build);
  // COMP-COCKPIT-7: retry only failed/aborted (killed = deliberately stopped).
  const canRetry = latest && ['failed', 'aborted'].includes(build.status) &&
    ['feature', 'bug'].includes(build.mode) && Boolean(build.featureCode?.trim()) &&
    Number.isFinite(Date.parse(build.completedAt));
  const [retrying, setRetrying] = useState(false);
  const why = failureWords(build.failureReason);

  const { review, dialog, held } = useBuildReview(async request => {
    let askAgain = null;
    setRetrying(true);
    try {
      const result = await startBuild(request);
      const outcome = buildOutcome(result, request.featureCode, 'Build restarted for ' + request.featureCode);
      notify(outcome.message, outcome.failed ? 'error' : 'info');
    } catch (e) {
      if (e.preview?.state === 'ready') { askAgain = { preview: e.preview }; return askAgain; }
      notify(e.message || 'Failed to restart build', e.status === 409 ? 'warn' : 'error');
    } finally {
      setRetrying(false);
      if (!askAgain) onRefresh?.(); // a reload takes this row away, and its question with it
    }
  });

  const trigger = useRef(null);
  const opened = useRef(false);
  const inspect = () => review({
    featureCode: build.featureCode, mode: build.mode,
    retryOf: { completedAt: build.completedAt, flowId: build.flowId ?? null },
  }, build);
  // A click on Review in Builds opens this same question once. It cannot
  // confirm it or come back after Cancel, a receipt or a refresh.
  useEffect(() => {
    if (!reviewOnOpen || opened.current) return;
    opened.current = true;
    if (!canRetry || held(build)) return;
    trigger.current?.focus();
    inspect();
  }, [reviewOnOpen, canRetry, build, held, inspect]);

  return (
    <div ref={root} className="flex flex-col gap-1 px-3 py-2.5 border-b border-border/50 hover:bg-muted/30 transition-colors">
      {dialog}
      {/* Row 1: status + feature code + relative time */}
      <div className="flex items-center gap-2">
        <span className={cn('text-[10px] px-1.5 py-0.5 rounded capitalize', statusCls)}>
          {buildLabel(build)}
        </span>
        {/* COMP-UI-LINKS-2: a feature code with no roadmap item is text that says why, never a dead button */}
        {build.featureCode && (featureItem ? (
          <button
            type="button"
            onClick={() => onSelectItem?.(featureItem.id)}
            className="text-[11px] font-mono text-blue-400 hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-400 cursor-pointer"
          >
            {build.featureCode}
          </button>
        ) : (
          <span className="text-[11px] font-mono text-muted-foreground" title="No roadmap item for this feature code">{build.featureCode}</span>
        ))}
        {build.mode === 'bug' && (
          <span className="text-[10px] px-1 py-0.5 rounded bg-rose-500/15 text-rose-400">bug</span>
        )}
        <RelativeTime date={build.completedAt} className="ml-auto text-[10px] shrink-0" />
      </div>

      {/* Row 2: metrics */}
      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
        <span>⏱ {formatDuration(build.durationMs)}</span>
        {cost && <span>💵 {cost}</span>}
        {builtSteps(build) === null ? <span>◆ steps not recorded</span>
          : typeof build.stepCount === 'number' && <span>◆ {build.stepCount} {build.stepCount === 1 ? 'step' : 'steps'}</span>}
      </div>

      {build.copy && <CopyLine copy={build.copy} />}
      {!unprotectedWords(build.copy ?? {}) && unprotectedWords(build) && <p className="mt-1 text-xs text-foreground">{unprotectedWords(build)}</p>}
      {build.roadmapNote && <p className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{build.roadmapNote}</p>}
      {build.endNotes?.map((note) => <p key={note} className="text-[11px] text-amber-400 [overflow-wrap:anywhere]">{note}</p>)}

      <details ref={attempt} onToggle={(e) => onToggleAttempt?.(e.currentTarget.open)} open={reviewOnOpen || undefined} className="min-w-0 text-xs [overflow-wrap:anywhere]">
        <summary className="cursor-pointer text-muted-foreground">Attempt details</summary>
        <div className="my-2 space-y-1 border-l-2 border-border pl-2">
          <p>{build.mode || 'Mode unknown'} · {build.startedAt || 'Start unknown'} → {build.completedAt || 'End unknown'}</p>
          {build.retryOf && <p>Retry of the attempt that ended {new Date(build.retryOf.completedAt).toLocaleString()}</p>}
          {canOpenRun(nav, build.flowId) && <button type="button" data-run={build.flowId} className="block text-left underline" onClick={() => leaveFor(build.flowId)}>
            Open this run
          </button>}
          {build.previousFlowId && (nav?.openRoom
            ? <button type="button" data-run={build.previousFlowId} className="block text-left underline" onClick={() => leaveFor(build.previousFlowId)}>
                Previous run · {build.previousFlowId}
              </button>
            : <p>Previous run · {build.previousFlowId}</p>)}
          {retriedBy && <p>Retried by the attempt that ended {new Date(retriedBy.completedAt).toLocaleString()}</p>}
          <p><RunCost row={build} /></p>
          {build.steps?.length ? (
            <AttemptSteps steps={build.steps} summaries />
          ) : <p>Step details unavailable for this attempt.</p>}
          {build.uncommittedFiles?.length > 0 && <p>Not in a commit · {build.uncommittedFiles.join(', ')}</p>}
          {build.uncommittedRecords?.length > 0 && <p className="[overflow-wrap:anywhere]">Project records outside the commit · {build.uncommittedRecords.join(', ')}</p>}
          {Object.entries(build.uncommittedOf ?? {}).map(([code, files]) => <p key={code}>Belongs to {code} · {files.join(', ')}</p>)}
          {why?.raw && <p>What the program said · {why.raw}</p>}
        </div>
      </details>

      {/* Row 3: failure reason (only for non-complete) + retry */}
      {(why || canRetry) && (
        <div className="flex items-center gap-2 min-w-0">
          {why && (
            <p className="text-[11px] text-red-400/90 [overflow-wrap:anywhere] flex-1 min-w-0">{why.text}</p>
          )}
          {canRetry && (
            <button
              type="button"
              ref={trigger}
              onClick={inspect}
              disabled={retrying || held(build)}
              className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 disabled:opacity-50 shrink-0 ml-auto cursor-pointer"
              title={`Restart build for ${build.featureCode}`}
              data-testid="past-build-retry"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              {retrying ? 'Retrying…' : 'Retry'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
