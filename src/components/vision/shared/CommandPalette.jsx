/**
 * CommandPalette — Cmd+K search overlay.
 *
 * Data source: useVisionStore() — NO React Query.
 * Default (empty query): the "Back to" row and the pending gates section. COMP-UI-GATES-IN-DRAWER-1: no "Blocked items"
 * section (it listed Compose's own roadmap, whatever project you work on); blocked items are one search or Roadmap > Blocked away.
 * Typed query (≥1 char): filtered items/gates/sessions grouped with section headers.
 * COMP-USABILITY-S3-FIND-FROM-TOP: two more sections after those, "Roadmap" (nodes of every level from the same whole-tree
 * find the Map's box uses, GET /api/roadmap/map/find) and "Units" (ids and titles from GET /api/units/index, read only while
 * the palette is open). A roadmap node opens on the Map (`onSelectRoadmapNode`), a unit its record panel where you are
 * (`onSelectUnit`); items, gates, sessions and the empty default are unchanged.
 *
 * Compose field names: item.title (not item.name), g.itemId (not g.item_id).
 *
 * Props: {
 *   open:         boolean
 *   onClose:      () => void
 *   onSelectItem: (id: string) => void
 *   onSelectGate: (id: string) => void
 *   onSelectRoadmapNode: (match: {level, id, path}) => void  — COMP-USABILITY-S3
 *   onSelectUnit: (id: string) => void                       — COMP-USABILITY-S3
 *   backTo:       {view, label} | null — COMP-COCKPIT-RULE-DEFAULT-1: first row, "Back to <room> › <label>"
 *   onBackTo:     () => void
 * }
 */
import { destinations } from '../../../overview/destinations.js';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Search, ShieldCheck, AlertTriangle, Activity, ArrowLeft, Map as MapIcon, Package } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { useVisionStore } from '../useVisionStore.js';
import { useShallow } from 'zustand/react/shallow';
import { LIFECYCLE_PHASE_LABELS, GATE_STEP_LABELS, gateLabel } from '../constants.js';
import StatusBadge from './StatusBadge.jsx';
import { useRoadmapFind, LEVEL_WORD, pathLine } from '@/lib/roadmapFind.js';
import { notLoadedWords } from '@/lib/sourceWords.js';
import { linkWords } from '@/lib/markdownPlain.js';
import { subscribeUnitIndex } from '@/lib/useUnitIndex.js';
import { subscribeOverviewWork, matchWork } from '../../../overview/searchBridge.js';
import { codeBeside, itemTitle } from '../../../../lib/item-record.js';

// COMP-USABILITY-S3 (defaults by job-17-opus, not owner-set): rows per new section.
const ROADMAP_CAP = 6;
const UNITS_CAP = 5;

/** Unit ids and titles matching every word of `q` (lowercase), one row per id (a unit on two lanes is one row). */
export function matchUnits(units, q, cap = UNITS_CAP) {
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const seen = new Map();
  for (const u of units ?? []) {
    if (!u?.id || seen.has(u.id)) continue;
    const hay = `${u.id} ${u.title ?? ''}`.toLowerCase();
    if (words.every((w) => hay.includes(w))) seen.set(u.id, u);
  }
  const all = [...seen.values()];
  const first = words[0];
  const rank = (u) => (u.id.toLowerCase() === first ? 0 : u.id.toLowerCase().startsWith(first) ? 1 : u.id.toLowerCase().includes(first) ? 2 : 3);
  return all.map((u, i) => [u, i]).sort(([a, i], [b, j]) => rank(a) - rank(b) || i - j).slice(0, cap).map(([u]) => u);
}

/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (A13-F10): the units of the chosen project. The index holds every lane's units, whatever the
 * project; `projectLanes` names the lanes of the project it was read for. A reading made for another project gives none.
 */
export function unitsOfProject(index, workspaceId) {
  if (!index?.data || (workspaceId && index.project !== workspaceId)) return [];
  const lanes = index.data.projectLanes;
  return Array.isArray(lanes) ? (index.data.units ?? []).filter((u) => lanes.includes(u?.lane)) : index.data.units;
}

/** One plain line per source that could not be searched: said beside the other hits too, never only when there are none. */
export function unreadSources(find, unitIndex) {
  const out = [];
  if (find.status === 'error') {
    out.push(find.noRoadmap ? 'This project has no roadmap to search.' : notLoadedWords('The roadmap could not be searched. Nothing from it is listed here.', find.error));
  }
  if (unitIndex?.error) {
    out.push(unitIndex.data ? 'Units could not be read again. The ones listed are from an earlier reading.' : 'Units could not be read. None are listed here.');
  } else if (unitIndex?.data) {
    const { projectLanes: lanes, projectQueues, coverage, error, warnings } = unitIndex.data;
    const failed = Object.keys(coverage ?? {}).filter((lane) => coverage[lane]?.error && (!Array.isArray(lanes) || lanes.includes(lane)));
    if (failed.length) out.push(`Units of ${failed.join(', ')} could not be read. Those listed may not be all.`);
    else if (projectQueues !== false && (error || warnings?.length)) out.push('Some units could not be read. Those listed may not be all.');
  }
  return out;
}

export default function CommandPalette({ workspaceId, recordsReady = true, open, onClose, onSelectItem, onSelectGate, onSelectSession, onSelectRoadmapNode, onSelectUnit, backTo = null, onBackTo, onOverview, onDestination, onSelectWork }) {
  const { items, gates, sessions } = useVisionStore(useShallow(s => ({ items: s.items, gates: s.gates, sessions: s.sessions })));
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);
  const find = useRoadmapFind(query, { limit: ROADMAP_CAP, enabled: open, project: workspaceId });
  const [unitIndex, setUnitIndex] = useState(null);
  useEffect(() => (open ? subscribeUnitIndex(setUnitIndex, workspaceId) : undefined), [open, workspaceId]);  // COMP-OVERVIEW-1 (plan section 3): the Overview's efforts and steps, published by its host while it is mounted.
  const [work, setWork] = useState(null);
  useEffect(() => (open ? subscribeOverviewWork(setWork) : undefined), [open]);
  // COMP-OVERVIEW-1: closing (Escape, a click outside, a pick) returns focus to whatever opened the palette.
  const openerRef = useRef(null);

  // Reset on open
  useEffect(() => {
    if (!open) {
      const el = openerRef.current;
      openerRef.current = null;
      if (el && el.isConnected && typeof el.focus === 'function') setTimeout(() => {
        // a pick that moved focus on purpose (a drawer opening) keeps it; only focus left on nothing goes back
        const at = document.activeElement;
        if (el.isConnected && (!at || at === document.body)) el.focus();
      }, 0);
      return;
    }
    {
      openerRef.current = typeof document !== 'undefined' ? document.activeElement : null;
      setQuery('');
      setCursor(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const results = useMemo(() => {
    if (!open) return [];

    // COMP-OVERVIEW-1: every Overview page (Briefing, Map and Storylines among them) and the rooms sheet are one keystroke away.
    const overviewRows = onOverview ? [
      ...destinations.flatMap(group => group.items.filter(item => item.page).map(item => ({
        type: 'overview', id: 'overview-' + item.page, tab: item.page, label: item.label, aliases: item.aliases,
      }))),
      { type: 'overview', id: 'overview-rooms', tab: null, label: 'All rooms', sub: null },
    ] : [];
    const backRows = backTo ? [{ type: 'back', id: `back-${backTo.view}`, label: backTo.label, sub: null }] : [];

    if (!query.trim()) {
      // Default: the "Back to" row, then pending gates
      const pendingGates = (recordsReady ? gates : [])
        .filter(g => g.status === 'pending')
        .slice(0, 3)
        .map(g => ({
          type: 'gate',
          id: g.id,
          label: gateLabel(g, items.find(i => i.id === g.itemId)),
          sub: GATE_STEP_LABELS[g.stepId] ? `${LIFECYCLE_PHASE_LABELS[g.fromPhase] ?? g.fromPhase} → ${LIFECYCLE_PHASE_LABELS[g.toPhase] ?? g.toPhase}` : null,
          status: 'pending',
          gate: g,
        }));

      return [
        ...backRows,
        ...overviewRows,
        ...(pendingGates.length ? [{ type: 'section', label: 'Pending Gates' }] : []),
        ...pendingGates,
      ];
    }

    const q = query.toLowerCase();
    const suiteRows = onDestination ? destinations.flatMap(group => group.items
      .filter(item => !item.page && !item.action && (item.view !== 'roadmap-map' || workspaceId))
      .map(item => ({ type: 'overview', id: 'suite-' + item.label, label: item.label, aliases: item.aliases, item }))) : [];
    const matchedOverview = [...overviewRows, ...suiteRows].filter(o => [o.label, ...(o.aliases ?? [])]
      .some(name => name.toLowerCase().includes(q)))
      .sort((a, b) => Number(b.label.toLowerCase() === q) - Number(a.label.toLowerCase() === q));
    const matchedWork = onSelectWork && (!workspaceId || work?.key === workspaceId) ? matchWork(work, query).map((w) => ({
      type: 'work', id: `work:${w.effort}:${w.step ?? ''}`, label: w.label, sub: w.sub, status: null, work: w,
    })) : [];

    // Items: match title, featureCode, description — cap 5
    const matchedItems = (recordsReady ? items : [])
      .filter(i =>
        i.title?.toLowerCase().includes(q) ||
        i.featureCode?.toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q)
      )
      .slice(0, 5)
      .map(i => ({
        type: 'item',
        id: i.id,
        label: itemTitle(i),
        sub: [codeBeside(i), i.type, i.phase ?? ''].filter((part) => part !== null).join(' · '),
        status: i.status,
        item: i,
      }));

    // Gates: match fromPhase, toPhase, item title — cap 3
    const matchedGates = (recordsReady ? gates : [])
      .filter(g =>
        (g.fromPhase || '').toLowerCase().includes(q) ||
        (g.toPhase || '').toLowerCase().includes(q) ||
        (items.find(i => i.id === g.itemId)?.title ?? '').toLowerCase().includes(q)
      )
      .slice(0, 3)
      .map(g => ({
        type: 'gate',
        id: g.id,
        label: gateLabel(g, items.find(i => i.id === g.itemId)),
        sub: g.status,
        status: g.status,
        gate: g,
      }));

    // Sessions: match featureCode, summary — cap 2
    const matchedSessions = (recordsReady ? sessions || [] : [])
      .filter(s =>
        (s.featureCode || '').toLowerCase().includes(q) ||
        (s.summary || '').toLowerCase().includes(q)
      )
      .slice(0, 2)
      .map(s => ({
        type: 'session',
        id: s.id,
        label: s.featureCode || s.id,
        sub: s.summary || s.agent || '',
        status: s.status,
        session: s,
      }));

    // COMP-USABILITY-S3: roadmap nodes (the server's whole-tree find) and unit ids
    const findBody = find.status === 'ok' && find.q === query.trim() ? find.body : null;
    const matchedRoadmap = (findBody?.matches ?? []).map(m => ({
      type: 'roadmap',
      id: `${m.level}:${m.id}`,
      label: `${m.id}  ${m.title ?? ''}`.trim(),
      sub: [LEVEL_WORD[m.level] ?? m.level, pathLine(m)].filter(Boolean).join(' · '),
      status: m.status ? m.status.toLowerCase() : null,
      match: m,
    }));
    const roadmapMore = findBody?.more ? [{ type: 'section', scope: '', label: `${findBody.more} more on the roadmap: type more, or use the Map's find box` }] : [];
    const matchedUnits = matchUnits(unitsOfProject(unitIndex, workspaceId), q).map(u => ({
      type: 'unit',
      id: `unit:${u.id}`,
      label: u.id,
      sub: [u.title, u.lane].filter(Boolean).join(' · '),
      status: null,
      unitId: u.id,
    }));

    return [
      ...matchedOverview,
      ...(matchedWork.length ? [{ type: 'section', label: 'Work' }] : []),
      ...matchedWork,
      ...(matchedItems.length ? [{ type: 'section', label: 'Items' }] : []),
      ...matchedItems,
      ...(matchedGates.length ? [{ type: 'section', label: 'Gates' }] : []),
      ...matchedGates,
      ...(matchedSessions.length ? [{ type: 'section', label: 'Sessions' }] : []),
      ...matchedSessions,
      ...(matchedRoadmap.length ? [{ type: 'section', label: 'Roadmap', scope: 'Configured source' }] : []),
      ...matchedRoadmap,
      ...roadmapMore,
      ...(matchedUnits.length ? [{ type: 'section', label: 'Units', scope: unitIndex?.data?.projectLanes ? 'This project' : 'All lanes' }] : []),
      ...matchedUnits,
    ];
  }, [open, workspaceId, recordsReady, query, items, gates, sessions, backTo, find, unitIndex, onOverview, onDestination, work, onSelectWork]);

  const unread = query.trim() ? unreadSources(find, unitIndex) : [];

  // Selectable results (filter out section headers)
  const selectables = results.filter(r => r.type !== 'section');

  const selectResult = useCallback((result) => {
    if (result.type === 'gate') onSelectGate?.(result.id);
    else if (result.type === 'item') onSelectItem?.(result.id);
    else if (result.type === 'session') {
      if (onSelectSession) onSelectSession(result.id);
      else onClose();
    }
    else if (result.type === 'back') onBackTo?.();
    else if (result.type === 'overview' && result.item) onDestination?.(result.item);
    else if (result.type === 'overview') onOverview?.(result.tab);
    else if (result.type === 'roadmap') onSelectRoadmapNode?.(result.match);
    else if (result.type === 'unit') onSelectUnit?.(result.unitId);
    else if (result.type === 'work') onSelectWork?.(result.work);
  }, [onSelectGate, onSelectItem, onSelectSession, onBackTo, onOverview, onDestination, onClose, onSelectRoadmapNode, onSelectUnit, onSelectWork]);

  const handleKeyDown = useCallback((e) => {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => (c + 1) % Math.max(1, selectables.length)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => (c - 1 + Math.max(1, selectables.length)) % Math.max(1, selectables.length)); return; }
    if (e.key === 'Enter') {
      const item = selectables[cursor];
      if (!item) return;
      e.preventDefault();
      selectResult(item);
      return;
    }
    if (e.key === 'Backspace' && query === '') { onClose(); return; }
  }, [selectables, cursor, query, onClose, selectResult]);

  // Map flat results to cursor index for selectables
  let selectableIdx = 0;

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[15vh]" onClick={onClose}>
      <div
        role="dialog" aria-label="Compose search"
        className="w-full max-w-[640px] mx-4 rounded-xl border border-slate-700 bg-card shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Search input */}
        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-700/50">
          <Search className="h-4 w-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => { setQuery(e.target.value); setCursor(0); }}
            onKeyDown={handleKeyDown}
            placeholder="Search items, gates, sessions…"
            aria-label="Search Compose"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
          />
          <kbd className="text-[10px] text-muted-foreground border border-border rounded px-1 py-0.5">esc</kbd>
        </div>

        {!recordsReady && (
          <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
            Waiting for this project’s records. Items, gates and sessions are hidden.
          </p>
        )}

        {unread.length > 0 && (
          <div role="status" data-testid="palette-unread" className="px-4 py-2 text-xs text-muted-foreground">
            {unread.map((line) => <p key={line}>{line}</p>)}
          </div>
        )}

        {/* Results */}
        <div className="max-h-[min(20rem,55dvh)] overflow-y-auto py-1">
          {results.length === 0 && (
            <div className="py-8 text-center text-xs text-muted-foreground">
              {!query ? 'No pending gates. Type to search items, gates, sessions, the roadmap and units'
                : find.status === 'loading' ? 'Searching the roadmap…'
                  : unread.length ? `Nothing matches “${query.trim()}” in what could be read`
                  : `Nothing on the roadmap or in units matches “${query.trim()}”, and no item, gate or session either`}
            </div>
          )}
          {results.map((result, idx) => {
            if (result.type === 'section') {
              return (
                <div key={`section-${idx}`} className="flex items-baseline justify-between gap-2 px-4 pt-2 pb-1">
                  <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                    {result.label}
                  </span>
                  {(result.scope ?? workspaceId) && (
                    <span className="truncate text-xs text-muted-foreground" title={result.scope ?? workspaceId}>
                      {result.scope ?? workspaceId}
                    </span>
                  )}
                </div>
              );
            }

            const selIdx = selectableIdx++;
            const isActive = cursor === selIdx;

            return (
              <button
                key={result.type + ":" + result.id}
                data-testid={result.type === 'work' ? `palette-work-${result.work.step ?? result.work.effort}` : undefined}
                className={cn(
                  'flex w-full items-center gap-3 px-4 py-2 text-left transition-colors',
                  isActive ? 'bg-accent/10' : 'hover:bg-muted/50',
                )}
                onMouseEnter={() => setCursor(selIdx)}
                onClick={() => selectResult(result)}
              >
                {/* Icon */}
                {result.type === 'gate' && <ShieldCheck className="h-4 w-4 text-amber-400 shrink-0" />}
                {result.type === 'item' && <AlertTriangle className="h-4 w-4 text-muted-foreground/60 shrink-0" />}
                {result.type === 'overview' && <MapIcon className="h-4 w-4 text-sky-400 shrink-0" />}
                {result.type === 'back' && <ArrowLeft className="h-4 w-4 text-muted-foreground/60 shrink-0" />}
                {result.type === 'session' && <Activity className="h-4 w-4 text-blue-400 shrink-0" />}
                {result.type === 'roadmap' && <MapIcon className="h-4 w-4 text-sky-400 shrink-0" />}
                {result.type === 'unit' && <Package className="h-4 w-4 text-emerald-400 shrink-0" />}
                {result.type === 'work' && <Activity className="h-4 w-4 text-violet-400 shrink-0" />}

                {/* Text */}
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-foreground truncate">{linkWords(result.label)}</div>
                  {result.sub && (
                    <div className="text-[10px] text-muted-foreground truncate">{linkWords(result.sub)}</div>
                  )}
                </div>

                {/* Status badge */}
                {result.status && (
                  <StatusBadge status={result.status} />
                )}
              </button>
            );
          })}
        </div>

        {/* Footer hint */}
        <div className="flex items-center gap-3 px-4 py-2 border-t border-slate-700/50 text-[10px] text-muted-foreground">
          <span><kbd className="border border-border rounded px-1">↑↓</kbd> navigate</span>
          <span><kbd className="border border-border rounded px-1">↵</kbd> select</span>
          <span><kbd className="border border-border rounded px-1">esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
