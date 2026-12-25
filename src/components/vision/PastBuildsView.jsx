import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, History, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import RelativeTime from './shared/RelativeTime.jsx';
import EmptyState from './shared/EmptyState.jsx';
import { useBuildReview, buildOutcome } from '../build/BuildReview.jsx';
import { startBuild } from '../../lib/startBuild.js';
import { settled, useStartReceipts } from '../../lib/startReceipts.js';
import { StartReceipts } from '../LaunchRecovery.jsx';
import { notify } from '../cockpit/NotificationBar.jsx';
import useKeptFilter from '../../lib/useKeptFilter.js';
import { failureWords } from '../../lib/buildFailure.js';
import { buildCostText, sumText, formatCost as sharedFormatCost } from '../../lib/format-cost.js';
import { notLoadedWords } from '../../lib/sourceWords.js';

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
  complete: 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30',
  failed: 'bg-red-500/15 text-red-400 border border-red-500/30',
  aborted: 'bg-amber-500/15 text-amber-400 border border-amber-500/30',
  killed: 'bg-slate-500/15 text-slate-400 border border-slate-500/30',
};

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

// COMP-COST-OWNER S2: one shared formatter; null keeps the row's cost chip unrendered.
const formatCost = (usd) => (usd === 0 ? null : sharedFormatCost(usd, { unknown: null }));

export default function PastBuildsView({ builds = [], loading = false, error, items = [], onSelectItem, featureFilter = null, onRefresh }) {
  // COMP-AUDIT-17: the focus chip pre-fills the feature search box; the user can still edit it.
  const [search, setSearch] = useKeptFilter(['past builds', 'search', featureFilter || ''], featureFilter || '');
  const [statusFilter, setStatusFilter] = useKeptFilter(['past builds', 'status'], 'all');

  const { rows: starts } = useStartReceipts();
  // A start that has ended is a new row here. Until the list is read again, the row before it would still offer its retry.
  const over = starts.filter(settled).map(row => row.request).join(' ');
  const reread = useRef(onRefresh);
  reread.current = onRefresh;
  useEffect(() => { if (over) reread.current?.(); }, [over]);
  const filtered = useMemo(() => {
    let result = builds;
    if (statusFilter !== 'all') {
      result = result.filter(b => b.status === statusFilter);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter(b => (b.featureCode || '').toLowerCase().includes(q));
    }
    return result;
  }, [builds, search, statusFilter]);

  const latest = useMemo(() => new Map([...builds].reverse().map(b => [b.featureCode, b])), [builds]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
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
          {['complete', 'failed', 'aborted', 'killed'].map(s => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>

        <span className="ml-auto text-[10px] text-muted-foreground">
          {filtered.length}/{builds.length}
        </span>
      </div>

      {/* Build list */}
      <div className="flex-1 overflow-auto">
        <StartReceipts rows={starts} className="p-3 border-b border-border" />
        {loading && <p role="status" className="p-4 text-sm text-muted-foreground">Loading build history…</p>}
        {!loading && error && <p role="alert" className="p-4 text-sm text-destructive">{notLoadedWords('Could not load build history.', error)}</p>}
        {!loading && !error && filtered.length === 0 && (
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
            items={items}
            onSelectItem={onSelectItem}
          />
        ))}
      </div>
    </div>
  );
}

function BuildRow({ build, items, onSelectItem, latest, onRefresh }) {
  const featureItem = build.featureCode
    ? items.find(i => i.featureCode === build.featureCode || i.feature_code === build.featureCode || i.lifecycle?.featureCode === build.featureCode)
    : null;
  const statusCls = STATUS_COLORS[build.status] || STATUS_COLORS.killed;
  const cost = sumText(formatCost(build.cost_usd), build.usd_unknown_count);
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

  return (
    <div className="flex flex-col gap-1 px-3 py-2.5 border-b border-border/50 hover:bg-muted/30 transition-colors">
      {dialog}
      {/* Row 1: status + feature code + relative time */}
      <div className="flex items-center gap-2">
        <span className={cn('text-[10px] px-1.5 py-0.5 rounded capitalize', statusCls)}>
          {build.status}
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
        {typeof build.stepCount === 'number' && <span>◆ {build.stepCount} {build.stepCount === 1 ? 'step' : 'steps'}</span>}
      </div>

      {build.roadmapNote && <p className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{build.roadmapNote}</p>}

      <details className="min-w-0 text-xs [overflow-wrap:anywhere]">
        <summary className="cursor-pointer text-muted-foreground">Attempt details</summary>
        <div className="my-2 space-y-1 border-l-2 border-border pl-2">
          <p>{build.mode || 'Mode unknown'} · {build.startedAt || 'Start unknown'} → {build.completedAt || 'End unknown'}</p>
          {build.retryOf && <p>Retry of the attempt that ended {new Date(build.retryOf.completedAt).toLocaleString()}</p>}
          <p>Run cost · {buildCostText(build)}</p>
          {build.steps?.length ? (
            <ol className="space-y-1">
              {build.steps.map((step, i) => (
                <li key={i} className="border-t border-border pt-1">
                  <span className="font-medium">{i + 1}. {step.id || 'Unnamed step'}</span>
                  <span className="text-muted-foreground"> · {step.status || 'Unknown'} · {formatDuration(step.durationMs)}{step.agent && ' · ' + step.agent}</span>
                  {step.summary && <p className="whitespace-pre-wrap">{step.summary}</p>}
                </li>
              ))}
            </ol>
          ) : <p>Step details unavailable for this attempt.</p>}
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
              onClick={() => review({
                featureCode: build.featureCode, mode: build.mode,
                retryOf: { completedAt: build.completedAt, flowId: build.flowId ?? null },
              })}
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
