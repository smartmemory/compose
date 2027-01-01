import { MapProgress } from './MapProgress.jsx';
import './roadmap-map.css';
import { wsFetch } from '@/lib/wsFetch.js';
import ExpandVisual from '../ExpandVisual.jsx';
/**
 * RoadmapMapView.jsx — the roadmap map page (COMP-ROADMAP-SCREEN-TWO-WAYS-1 Way B, carried forward by COMP-ROADMAP-SCREEN-MAP-FINISH-1)
 * on GET /api/roadmap/map.
 * One row component (MapRow) for all three levels, block, feature, task: status, counts, drift flags, and on a
 * block the idea count as one small number that opens a per-cluster count list (never a row per idea).
 * Children load when a row opens, a page at a time; the whole tree is never in the browser.
 * COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: a task row's id and title open the unit's record in a side panel beside the Map
 * (shared/UnitRecordPanel.jsx, the one Day uses); its verdict opens the same panel with the report shown. One panel at a
 * time; the Map keeps its open rows and scroll. The task's folder "open" moved from the row to the panel's bottom row.
 * COMP-USABILITY-S2-ONE-ROADMAP-ONE-ADDRESS: the open rows and the row the place points at live only in the address
 * (`lib/url-state.js`: `open=` per expanded row, `node=<level>:<id>`). Every way in, a click, reload, back, a Graph -> Map
 * switch, a pasted link or Day's "Roadmap entry", reads the same `parseUrl`; every change writes through `buildUrl`. A node
 * arriving re-opens its path (block, feature; from the loaded rows, else the roadmap records lookup); a task node opens its
 * record panel; a node no longer on the roadmap shows one line saying so.
 * COMP-USABILITY-S3-FIND-FROM-TOP: the box at the top finds over the whole roadmap (every level, GET /api/roadmap/map/find),
 * not only the open level; matches show grouped by path (RoadmapFindResults.jsx) and a chosen one opens through the same
 * address (`node=`, its path added to `open=`). The drift select still acts on the level opened last.
 * COMP-USABILITY-S5-FEATURE-PANEL: a feature row's id and title open the feature panel (FeaturePanel.jsx) beside the Map
 * (`node=feature:<id>`, the same slot as the record panel: one panel at a time); its roadmap entry is read inside Compose.
 * COMP-USABILITY-S6-BLOCK-PANEL: a block row's id and title open the block panel (BlockPanel.jsx) in the same slot
 * (`node=block:<id>`); the chevron still expands the block in place. Its drift links set this view's drift filter on the block.
 * The chevron still expands the feature's tasks in place. A unit clicked in the panel opens its record in the panel's place.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, ChevronDown, Lightbulb } from 'lucide-react';
import EntityLink from '@/components/shared/EntityLink.jsx';
import { Badge } from '@/components/ui/badge.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { cn } from '@/lib/utils.js';
import { statusWord } from '@/lib/statusWord.js';
import { lostWords, whyWords } from '@/lib/sourceWords.js';
import { useRoadmapLevels, keyOf, ROOT } from '@/lib/useRoadmapLevels.js';
import { SORT_LABELS, FLAG_SHORT, FLAG_KEYS, countWord, fetchBlockIdeas } from '@/lib/roadmapMapClient.js';
import { ideaHref } from '@/components/vision/ideaLinks.js';
import { useNavigation } from '@/lib/navigation.jsx';
import UnitRecordPanel from '@/components/shared/UnitRecordPanel.jsx';
import FeaturePanel from './FeaturePanel.jsx';
import BlockPanel, { showBlockOnDay } from './BlockPanel.jsx';
import { REPORT_FILE } from '@/components/cockpit/ops/looks/UnitRecord.jsx';
import { parseUrl, buildUrl, rowKey, parseRowKey } from '../../../lib/url-state.js';
import { useRoadmapFind, matchRow, matchOpenRows } from '@/lib/roadmapFind.js';
import RoadmapFindResults, { displayOrder } from './RoadmapFindResults.jsx';

const STATUS_TONE = {
  BLOCKED: 'text-rose-400', IN_PROGRESS: 'text-blue-400', PARTIAL: 'text-sky-400', PLANNED: 'text-slate-300',
  PARKED: 'text-slate-500', COMPLETE: 'text-emerald-400', SUPERSEDED: 'text-violet-400', KILLED: 'text-slate-600',
};
const SHORT = { PLANNED: 'NS', IN_PROGRESS: 'IP', PARTIAL: 'PA', BLOCKED: 'BL', COMPLETE: 'CO', SUPERSEDED: 'SU', PARKED: 'PK', KILLED: 'KI' };
const CHILD_WORD = { block: 'features', feature: 'tasks' };
const GRID = 'grid grid-cols-[minmax(0,1fr)_5.5rem_9rem_3.5rem_10rem_3rem] items-start gap-2';
// With the record panel open beside it the Map is ~420 px narrower: the side columns shrink so the title column stays readable.
const GRID_NARROW = 'grid grid-cols-[minmax(0,1fr)_4.5rem_7rem_3rem_6rem_2.5rem] items-start gap-1.5';

/** The ideas of one group, each a link to its page in Ideas, and in words what matched nothing. */
function GroupIdeas({ group, workspace }) {
  return (
    <>
      {group.refs?.map((idea) => (
        <a key={idea.id} href={ideaHref(workspace, idea.id)} data-map-idea={idea.id}
          className="flex min-h-6 items-baseline gap-2 pl-10 text-sky-400 hover:underline">
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">{idea.id}</span>
          <span className="min-w-0 break-words">{idea.title}</span>
          {idea.status !== 'NEW' && <span className="shrink-0 text-[10px] text-muted-foreground">{idea.status.toLowerCase()}</span>}
        </a>
      ))}
      {group.unmatched?.map(({ id, reason }) => (
        <div key={id} className="flex gap-2 pl-10 text-muted-foreground"><span className="shrink-0 font-mono text-[10px]">{id}</span>{reason}</div>
      ))}
      {group.reason && <div className="pl-10 text-muted-foreground">{group.reason}</div>}
    </>
  );
}

function IdeaList({ block, cut }) {
  const [state, setState] = useState({ loading: true });
  React.useEffect(() => {
    let live = true;
    fetchBlockIdeas(block,cut).then((b) => live && setState({ body: b }), (e) => live && setState({ error: String(e.message ?? e) }));
    return () => { live = false; };
  }, [block,cut]);
  if (state.loading) return <div className="pl-8 py-1 text-[11px] text-muted-foreground">loading ideas…</div>;
  if (state.error) return <div className="pl-8 py-1 text-[11px] text-rose-400">{lostWords('The list of ideas', state.error)}</div>;
  return (
    <div className="ml-8 my-1 max-h-72 overflow-auto rounded border border-border/60 text-[11px]" data-idea-list={block}>
      {state.body.clusters.map((c) => (
        <div key={`${c.line}:${c.cluster}`} className="px-2 py-0.5 border-b border-border/30 last:border-0">
          <div className="flex gap-2">
            <span className="w-8 shrink-0 text-right tabular-nums text-amber-300" title={c.ideas === null ? 'number of ideas unknown' : undefined}>{c.ideas ?? '?'}</span>
            <span className="w-14 shrink-0 text-muted-foreground tabular-nums">{c.new ?? '?'} new</span>
            <span className="truncate" title={c.cluster}>{c.cluster}</span>
          </div>
          <GroupIdeas group={c} workspace={state.body.workspace} />
        </div>
      ))}
    </div>
  );
}

/** Where a row came from: a feature's roadmap file and line, a task's unit folder. Copyable text, plus a link when the file is on this machine. */
export function SourceLine({ node, noOpen = false }) {
  const src = node.source;
  if (!src?.file) return null;
  const text = src.line ? `${src.file}:${src.line}` : src.file;
  const unitIds = node.level === 'task' && node.units?.length ? node.units.join(', ') : null;
  const copy = () => { try { navigator.clipboard?.writeText(text); } catch { /* clipboard may be refused; the text is selectable */ } };
  return (
    <div className="flex items-center gap-1.5 min-w-0 text-[10px] text-muted-foreground" data-source-for={node.id}>
      <span className="select-text font-mono truncate" title={unitIds ? `unit folders: ${unitIds}` : text} data-source-text="">{text}</span>
      <button type="button" onClick={copy} className="shrink-0 hover:text-foreground" aria-label={`copy ${text}`}>copy</button>
      {noOpen ? null : node.source_path
        ? <EntityLink kind="localfile" id={node.source_path} label="open" className="text-[10px]" />
        : <span title="this file is not on this machine" data-no-local="">no local file</span>}
    </div>
  );
}

/** One row, every level. */
export function MapRow({ node, depth, expanded, onToggle, ideasOpen, onIdeas, onRecord = null, recordOpen = false, grid = GRID, onFeature = null, onBlock = null }) {
  const isTask = node.level === 'task' && Boolean(onRecord);
  const isFeature = node.level === 'feature' && Boolean(onFeature);
  const isBlock = node.level === 'block' && Boolean(onBlock);
  const flags = Object.entries(node.flags ?? {});
  const canOpen = node.children > 0;
  const byStatus = Object.entries(node.by_status ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className={cn(grid, 'px-2 py-[3px] text-[12px] border-b border-border/30 hover:bg-accent/5', recordOpen && 'bg-sky-500/10')}
      data-map-row={node.level} data-node-id={node.id}>
      <div className="min-w-0" style={{ paddingLeft: depth * 18 }}>
      <div className="flex flex-wrap items-start gap-x-1 min-w-0">
        <button type="button" aria-label={expanded ? 'close' : 'open'} onClick={() => canOpen && onToggle(node)}
          className={cn('w-4 h-4 shrink-0 flex items-center justify-center text-muted-foreground', !canOpen && 'invisible')}>
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        {isTask ? (
          <button type="button" onClick={() => onRecord(node)} data-record-for={node.id} aria-pressed={recordOpen}
            title={`show the record of ${node.id} beside the map`}
            className="flex flex-wrap items-start gap-x-1 min-w-0 flex-1 text-left rounded hover:text-sky-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500">
            {node.id !== node.title && <span className="max-w-full [overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground">{node.id}</span>}
            <span className="min-w-[8rem] flex-1 line-clamp-2 break-words underline-offset-2 hover:underline" data-map-title="">{node.title}</span>
          </button>
        ) : isFeature ? (
          <button type="button" onClick={() => onFeature(node)} data-feature-for={node.id} aria-pressed={recordOpen}
            title={`read the roadmap entry of ${node.id} beside the map`}
            className="flex flex-wrap items-start gap-x-1 min-w-0 flex-1 text-left rounded hover:text-sky-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500">
            {node.id !== node.title && <span className="max-w-full [overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground">{node.id}</span>}
            <span className="min-w-[8rem] flex-1 line-clamp-2 break-words underline-offset-2 hover:underline" title={node.title} data-map-title="">{node.title}</span>
          </button>
        ) : isBlock ? (
          <button type="button" onClick={() => onBlock(node)} data-block-for={node.id} aria-pressed={recordOpen}
            title={`show what is moving, stuck and waiting in block ${node.id} beside the map`}
            className="flex flex-wrap items-start gap-x-1 min-w-0 flex-1 text-left rounded hover:text-sky-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500">
            {node.id !== node.title && <span className="max-w-full [overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground">{node.id}</span>}
            <span className="min-w-[8rem] flex-1 line-clamp-2 break-words font-medium underline-offset-2 hover:underline" title={node.title} data-map-title="">{node.title}</span>
          </button>
        ) : (
          <>
            {node.id !== node.title && <span className="max-w-full [overflow-wrap:anywhere] font-mono text-[11px] text-muted-foreground">{node.id}</span>}
            <span className={cn('min-w-[8rem] flex-1 line-clamp-2 break-words', node.level === 'block' && 'font-medium')} title={node.title} data-map-title="">{node.title}</span>
          </>
        )}
        {node.not_sure && <Badge variant="outline" className="h-4 px-1 text-[9px] text-amber-400 shrink-0" title={node.not_sure}>not sure</Badge>}
      </div>
        {node.level !== 'block' && <div className="pl-5"><SourceLine node={node} noOpen={isTask} /></div>}
      </div>
      {isBlock && !node.status ? <MapProgress node={node} /> : <span className={cn('text-[11px]', STATUS_TONE[node.status])} title={node.statusNote}>{node.status ? statusWord(node.status).toLowerCase() : 'No status'}</span>}
      <span className="text-[11px] text-muted-foreground truncate" title={byStatus.map(([s, n]) => `${statusWord(s).toLowerCase()} ${n}`).join(', ')}>
        {isBlock && !node.status && node.taskEvidenceUnavailable
          ? byStatus.filter(([s])=>s !== 'COMPLETE').map(([s,n])=>n+' '+statusWord(s).toLowerCase()).join(' · ') || ''
          : isTask && node.verdict
          ? <button type="button" onClick={() => onRecord(node, REPORT_FILE)} data-verdict-for={node.id} title={`open the report of ${node.id} beside the map`}
              className="max-w-full truncate text-left text-sky-400 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 rounded">{node.verdict}</button>
          : node.level === 'task' ? (node.verdict ?? 'no verdict') : node.taskEvidenceUnavailable && node.level === 'feature' ? 'Task evidence unavailable' : `${countWord(node.children, CHILD_WORD[node.level])}${byStatus.length ? ': ' : ''}${byStatus.slice(0, 3).map(([s, n]) => `${SHORT[s] ?? s} ${n}`).join(' ')}`}
      </span>
      <span className="text-[11px] tabular-nums text-muted-foreground text-right">{node.taskEvidenceUnavailable ? 'Unknown' : node.open_tasks ? `${node.open_tasks} open` : ''}</span>
      <span className="flex flex-wrap gap-1 min-w-0" data-drift-chips="">
        {flags.map(([f, n]) => (
          <span key={f} title={f} className="shrink-0 rounded bg-rose-500/10 px-1 text-[10px] text-rose-400">
            {FLAG_SHORT[f] ?? f}{node.level === 'block' ? ` ${n}` : ''}
          </span>
        ))}
      </span>
      <span className="text-right">
        {node.ideas && (
          <button type="button" onClick={() => onIdeas(node)} data-ideas-for={node.id}
            title={`${node.ideas.count ?? 'Unknown number of'} ideas in ${node.ideas.clusters} clusters`}
            className={cn('inline-flex items-center gap-0.5 rounded px-1 text-[10px] text-amber-300 hover:bg-amber-500/10', ideasOpen && 'bg-amber-500/10')}>
            <Lightbulb className="h-3 w-3" />{node.ideas.count ?? '?'}
          </button>
        )}
      </span>
    </div>
  );
}

const NO_FILTER = { flag: '', q: '' };
const FIND_KEYS = { ArrowDown: 1, ArrowUp: -1 };

// 1. The place in the address ---------------------------------------------------------------------------------------------
const NO_ROWS = [];
const readPlace = () => {
  const u = parseUrl(globalThis.location?.search ?? '', '', null);
  return { node: u.node ?? null, open: u.open ?? NO_ROWS };
};

/** The Map place as the address holds it, re-read on Back / Forward; `go` writes a new one (push, or replace). */
export function useMapPlace() {
  const [place, setPlace] = useState(readPlace);
  useEffect(() => {
    const onPop = () => setPlace(readPlace());
    globalThis.addEventListener?.('popstate', onPop);
    return () => globalThis.removeEventListener?.('popstate', onPop);
  }, []);
  const go = useCallback((next, { replace = false } = {}) => {
    const loc = globalThis.location;
    if (!loc || !globalThis.history) { setPlace({ node: next.node ?? null, open: next.open ?? NO_ROWS }); return; }
    const url = `${loc.pathname}${buildUrl({ view: 'roadmap-map', pane: null, ribbonHash: '', node: next.node, open: next.open }, loc.search)}`;
    globalThis.history[replace ? 'replaceState' : 'pushState'](globalThis.history.state, '', url);
    setPlace(readPlace());
  }, []);
  return [place, go];
}

/** The key of a row's parent row (a feature's block, a task's feature), or null for a block. */
export const parentKeyOf = (row) => (row?.level === 'feature' ? `block:${row.parent}` : row?.level === 'task' ? `feature:${row.parent}` : null);

/** The records lookup (the one Day reads): id -> { feature, block }, to find the path of a row not loaded yet. */
async function fetchPathOf(row, cut) {
  const res = await wsFetch('/api/roadmap/map/units' + (cut ? '?cut=' + encodeURIComponent(cut) : ''));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `roadmap lookup ${res.status}`);
  const e = body.records?.[row.id];
  if (!e) return null;
  return row.level === 'task' ? [`block:${e.block}`, `feature:${e.feature}`] : row.level === 'feature' ? [`block:${e.block}`] : [];
}

/**
 * Entries of the text roadmap the loader could not read (COMP-ROADMAP-RECORDS-LOADER-1): one line with the count and the
 * reasons, opening to the list (line, reason, id, text). Never hidden: shown with 0 too, so "nothing dropped" is visible.
 */
export function NotParsedLine({ notParsed }) {
  if (!notParsed) return null;
  const reasons = Object.entries(notParsed.by_reason ?? {}).map(([r, n]) => `${r} ${n}`).join(', ');
  return (
    <details className="px-3 py-1 border-b border-border text-[11px] text-muted-foreground" data-not-parsed={notParsed.count}>
      <summary className="cursor-pointer select-none">
        not parsed ({notParsed.count}){reasons ? `: ${reasons}` : ''}
      </summary>
      <ul className="mt-1 max-h-48 overflow-auto font-mono text-[10px]" data-not-parsed-list="">
        {(notParsed.items ?? []).map((r) => (
          <li key={`${r.line}:${r.id}:${r.reason}`} className="truncate" title={r.text ?? ''}>
            {r.line ? 'line '+r.line+' · ' : ''}{r.reason} · {r.id ?? '(no id)'}{r.text ? ` · ${r.text}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function RoadmapMapView({ selection, onPick } = {}) {
  const [sort, setSort] = useState('file');
  const { levels, open, more, setFilter } = useRoadmapLevels(sort);
  const [place, go] = useMapPlace();
  const expanded = useMemo(() => new Set(place.open.map(rowKey)), [place.open]);
  const rowsByKey = useMemo(() => {
    const m = new Map();
    for (const lv of Object.values(levels)) for (const n of lv.children ?? []) m.set(keyOf(n), n);
    return m;
  }, [levels]);
  const [gone, setGone] = useState(null); // { id, why } when the address names a row the Map cannot find
  const [ideasOpen, setIdeasOpen] = useState(() => new Set());
  // The filter applies to one level, the one the reader last opened (the block level while nothing is open).
  const [target, setTarget] = useState(null); // node whose children are filtered; null = blocks
  const [flag, setFlag] = useState('');
  const [text, setText] = useState('');
  const cut = levels[ROOT]?.scope?.cut;
  const loaded = levels[ROOT]?.total != null || !!levels[ROOT]?.error;
  const recordsOnly = levels[ROOT]?.scope?.taskEvidenceUnavailable && !levels[ROOT].scope.source;
  const result = useRoadmapFind(text, { cut, enabled: loaded });
  const find = text.trim() && (!loaded || result.q !== text.trim())
    ? { status: 'loading', q: text.trim(), body: null }
    : result;
  // The marked match belongs to one answer: a new answer starts at its first match, with no moment in which a key press is lost.
  const [mark, setMark] = useState({ body: null, at: 0 });
  const findActive = mark.body === find.body ? mark.at : 0;
  const setFindActive = useCallback((next) => setMark((m) => {
    const at = m.body === find.body ? m.at : 0;
    return { body: find.body, at: typeof next === 'function' ? next(at) : next };
  }), [find.body]);
  const prevTarget = React.useRef(null);
  // A new sort drops every level: forget the target and the expansion with it (the filter text stays).
  useEffect(() => { prevTarget.current = null; setTarget(null); }, [sort]);

  const targetKey = target ? keyOf(target) : ROOT;
  useEffect(() => {
    const prevKey = prevTarget.current ? keyOf(prevTarget.current) : ROOT;
    if (prevKey !== targetKey) setFilter(prevTarget.current, NO_FILTER);
    prevTarget.current = target;
    setFilter(target, { flag, q: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `target` is represented by targetKey
  }, [flag, targetKey, setFilter]);

  // Every open row in the address has its children loaded (a reload, Back, a Graph -> Map switch, a pasted link).
  useEffect(() => { if (loaded) for (const r of place.open) open(r); }, [place.open, open, loaded]);

  /** True when row `key` is `ancestor` or sits under it (by the loaded rows' parents). */
  const under = useCallback((key, ancestor) => {
    for (let k = key, i = 0; k && i < 3; k = parentKeyOf(rowsByKey.get(k)), i += 1) if (k === ancestor) return true;
    return false;
  }, [rowsByKey]);

  // Opening or closing a row is one address change (one Back step); it never moves `node`, so a record panel stays open.
  const toggle = useCallback((node) => {
    const k = keyOf(node);
    if (expanded.has(k)) {
      go({ node: place.node, open: place.open.filter((r) => !under(rowKey(r), k)) }); // closing a row closes the rows under it too
      // closing the level the filter sits on moves it to the parent level if that is still open, else to the blocks
      const pk = parentKeyOf(node);
      setTarget((t) => (t && keyOf(t) === k ? (pk && expanded.has(pk) ? rowsByKey.get(pk) ?? null : null) : t));
    } else {
      go({ node: place.node, open: [...place.open, { level: node.level, id: node.id }] });
      open(node);
      setTarget(node);
    }
  }, [expanded, open, go, place, under, rowsByKey]);
  const toggleIdeas = useCallback((node) => {
    setIdeasOpen((prev) => { const n = new Set(prev); if (n.has(node.id)) n.delete(node.id); else n.add(node.id); return n; });
  }, []);

  // COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: one record panel at a time beside the Map; a second click switches it.
  const [record, setRecord] = useState(null); // {id, file, folderPath} | null
  // Opening or closing the panel narrows or widens every row, so rows change height: keep the reader's place by holding the
  // top visible row at the same spot on screen across that change (a plain scrollTop would drift or be clamped).
  const mapRef = useRef(null);
  const anchor = useRef(null);
  // COMP-USABILITY-S5: the feature panel is the address's own `node=feature:<id>` (no copy in state).
  const featureId = place.node?.level === 'feature' ? place.node.id : null;
  // COMP-USABILITY-S6: the block panel is the address's own `node=block:<id>` too.
  const blockId = place.node?.level === 'block' ? place.node.id : null;
  // A narrow layout replaces the table with the detail panel. Leave the
  // table and its error visible if a saved block no longer resolves.
  const showBlock = blockId && !levels[ROOT]?.error && gone?.id !== blockId;
  const panelOpen = Boolean(record || featureId || showBlock);
  const returnFocus = useRef(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const map = mapRef.current;
    if (panelOpen && loaded && map && !map.getClientRects().length) {
      map.nextElementSibling?.querySelector('button[aria-label^="Close"]')?.focus();
    } else if (!panelOpen && wasOpen.current) {
      const previous = returnFocus.current;
      (previous?.isConnected ? previous : map?.querySelector('[data-roadmap-search]'))?.focus({preventScroll:true});
    }
    wasOpen.current = panelOpen;
  }, [panelOpen, loaded, featureId, blockId, record?.id]);
  const openNow = useRef(false);
  openNow.current = panelOpen;
  const takeAnchor = useCallback(() => {
    const v = mapRef.current?.querySelector('[data-radix-scroll-area-viewport]');
    if (!v) { anchor.current = null; return; }
    const top = v.getBoundingClientRect().top;
    // the first row whose top is in view: a row cut at the top edge changes height too, so it would not hold the view
    const row = [...v.querySelectorAll('[data-map-row]')].find((r) => r.getBoundingClientRect().top >= top - 1);
    anchor.current = row ? { level: row.dataset.mapRow, id: row.dataset.nodeId, off: row.getBoundingClientRect().top - top } : null;
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current;
    anchor.current = null;
    const v = mapRef.current?.querySelector('[data-radix-scroll-area-viewport]');
    if (!a || !v) return;
    const row = [...v.querySelectorAll(`[data-map-row="${a.level}"]`)].find((r) => r.dataset.nodeId === a.id);
    if (row) v.scrollTop += row.getBoundingClientRect().top - v.getBoundingClientRect().top - a.off;
  }, [panelOpen]);
  // A task row click names that task in the address (`node=task:<id>`) and opens its record; closing the panel clears `node`.
  const openRecord = useCallback((node, file = null) => {
    if (!openNow.current) takeAnchor();
    setRecord({ id: node.id, file, folderPath: node.source_path ?? null });
    if (!(place.node?.level === 'task' && place.node.id === node.id)) go({ node: { level: 'task', id: node.id }, open: place.open });
  }, [takeAnchor, go, place]);
  const closeRecord = useCallback(() => { takeAnchor(); setRecord(null); go({ node: null, open: place.open }); }, [takeAnchor, go, place]);
  // A feature row click names that feature in the address (`node=feature:<id>`); the panel follows the address.
  const openFeature = useCallback((node) => {
    if (!openNow.current) takeAnchor();
    if (!(place.node?.level === 'feature' && place.node.id === node.id)) go({ node: { level: 'feature', id: node.id }, open: place.open });
  }, [takeAnchor, go, place]);
  // A block row click names that block in the address (`node=block:<id>`); the panel follows the address.
  const openBlock = useCallback((node) => {
    if (!openNow.current) takeAnchor();
    if (!(place.node?.level === 'block' && place.node.id === node.id)) go({ node: { level: 'block', id: node.id }, open: place.open });
  }, [takeAnchor, go, place]);
  // A drift kind in the block panel filters the block's features to it: the block is opened (one address change, the panel
  // stays) and becomes the filter's level, so the select shows the kind and the rows below the block match it.
  const driftOnBlock = useCallback((blockNode, kind) => {
    if (!blockNode) { setFlag(kind); return; }
    const k = keyOf(blockNode);
    if (!expanded.has(k)) go({ node: place.node, open: [...place.open, { level: 'block', id: blockNode.id }] });
    open(blockNode);
    setTarget(blockNode);
    setFlag(kind);
  }, [expanded, go, place, open]);
  // COMP-USABILITY-S3: a chosen find match is one address change: it names the match and opens its path (rows already open
  // stay open); the arriving-node effects below then page to its row, bring it into view and open a unit's record.
  const chooseMatch = useCallback((m) => {
    if (!m) return;
    const have = new Set(place.open.map(rowKey));
    const add = matchOpenRows(m).filter((r) => !have.has(rowKey(r)));
    go({ node: matchRow(m), open: [...place.open, ...add] });
    setText('');
  }, [go, place]);
  const onFindKey = useCallback((e) => {
    const matches = displayOrder(find.body?.matches);
    if (e.key === 'Escape') { setText(''); return; }
    if (FIND_KEYS[e.key] && matches.length) {
      e.preventDefault();
      setFindActive((i) => (i + FIND_KEYS[e.key] + matches.length) % matches.length);
    } else if (e.key === 'Enter' && find.status === 'ok' && matches.length) {
      e.preventDefault();
      chooseMatch(matches[Math.min(findActive, matches.length - 1)]);
    }
  }, [find, findActive, setFindActive, chooseMatch]);

  // 2. A node arriving (load, Back, a pasted link, Day): open its path once, find its row, open a task's record ------------
  const nodeKey = place.node ? rowKey(place.node) : null;
  const nodeRow = nodeKey ? rowsByKey.get(nodeKey) ?? null : null;
  const arrived = useRef(null);
  const [holder, setHolder] = useState(null); // {node, level}: the level whose pages must hold that arriving node's row
  useEffect(() => {
    if (!nodeKey) { arrived.current = null; setGone(null); setHolder(null); return undefined; }
    if (!loaded || arrived.current === nodeKey) return undefined;
    arrived.current = nodeKey;
    setGone(null);
    setHolder(null);
    const node = place.node;
    const fill = (path) => {
      const have = new Set(place.open.map(rowKey));
      const add = path.filter((k) => !have.has(k)).map(parseRowKey);
      if (add.length) go({ node, open: [...add, ...place.open] }, { replace: true });
      setHolder({ node: nodeKey, level: path.length ? path[path.length - 1] : ROOT });
    };
    if (node.level === 'block') { fill([]); return undefined; }
    if (nodeRow) { // already on screen: its path is the loaded rows' parents
      const path = [];
      for (let k = parentKeyOf(nodeRow); k; k = parentKeyOf(rowsByKey.get(k))) path.unshift(k);
      fill(path);
      return undefined;
    }
    let live = true;
    fetchPathOf(node,cut).then((path) => {
      if (!live) return;
      if (path === null) setGone({ id: node.id, why: 'is not on the roadmap now' });
      else fill(path);
    }, (e) => {
      if (!live) return;
      console.warn(`[roadmap-map] WARNING the place of ${nodeKey} could not be looked up: ${e.message ?? e}`);
      setGone({ id: node.id, why: 'could not be placed: the roadmap lookup could not be read' });
    });
    return () => { live = false; arrived.current = null; };
  }, [nodeKey,loaded,cut]); // eslint-disable-line react-hooks/exhaustive-deps -- runs once per arriving node

  // The node's row: page its level until it shows (a feature past the first 50 of a block), else say it is gone.
  useEffect(() => {
    // A holder left by the node before this one says nothing about this one: on the pass where the node changes, it is still here.
    if (!holder || holder.node !== nodeKey || nodeRow || gone) return;
    const lv = levels[holder.level];
    if (!lv || lv.loading || lv.error) return;
    if (lv.next_offset != null) { more(holder.level === ROOT ? null : parseRowKey(holder.level)); return; }
    setGone({ id: place.node.id, why: 'is not on the roadmap now' });
  }, [holder, nodeKey, nodeRow, gone, levels, more, place.node]);

  // A task node opens its record (once its row is loaded: the panel needs its folder); any other node, or none, closes it.
  useEffect(() => {
    if (place.node?.level !== 'task') { if (record) setRecord(null); return; }
    if (nodeRow && record?.id !== nodeRow.id) setRecord({ id: nodeRow.id, file: null, folderPath: nodeRow.source_path ?? null });
  }, [place.node, nodeRow]); // eslint-disable-line react-hooks/exhaustive-deps -- `record` is the effect's output
  // Bring the node's row into view when it first shows.
  const shown = useRef(null);
  useEffect(() => {
    if (!nodeRow || shown.current === nodeKey) return;
    shown.current = nodeKey;
    const el = mapRef.current?.querySelector(`[data-map-row="${nodeRow.level}"][data-node-id="${globalThis.CSS?.escape ? globalThis.CSS.escape(nodeRow.id) : nodeRow.id}"]`);
    el?.scrollIntoView?.({ block: 'center' });
  }, [nodeRow, nodeKey]);
  // The feature this Map has open is the shell's pick; another pick, or its clear, closes it here (A13 E-11).
  const pickedCode = selection?.code || '';
  const featureNames = featureId ? [featureId, nodeRow?.canonicalId, ...(nodeRow?.aliases ?? [])].filter(Boolean) : [];
  const openKey = featureNames.join(' ');
  const pick = useRef({ key: '', names: [], code: pickedCode });
  useEffect(() => {
    if (!onPick) return;
    const before = pick.current;
    pick.current = { key: openKey, names: featureNames, code: pickedCode };
    if (featureId && openKey !== before.key) {
      onPick({ id: nodeRow?.canonicalId ?? featureId, code: featureId, title: nodeRow?.title ?? '' }, (code) => featureNames.includes(code));
    } else if (!place.node && before.names.includes(pickedCode)) onPick(null);
    else if (featureId && pickedCode !== before.code && !featureNames.includes(pickedCode)) closeRecord();
  }, [openKey, place.node, pickedCode]); // eslint-disable-line react-hooks/exhaustive-deps -- a pick or its clear, not a new callback
  const nav = useNavigation();
  const onShowDay = nav?.openView ? () => nav.openView('day') : null;
  const onOpenBoard = nav?.openRoom && record && nav.canNavigate?.('unit', record.id) !== false
    ? ({ id, lane }) => nav.openRoom('cadence', { kind: 'unit', id, lane }) : null;

  const renderLevel = (key, parent, depth) => {
    const lv = levels[key];
    if (!lv) return null;
    return (
      <>
        {lv.children.map((n) => (
          <React.Fragment key={keyOf(n)}>
            <MapRow node={n} depth={depth} expanded={expanded.has(keyOf(n))} onToggle={toggle}
              ideasOpen={ideasOpen.has(n.id)} onIdeas={toggleIdeas} onRecord={openRecord} onFeature={openFeature} onBlock={openBlock} recordOpen={keyOf(n) === nodeKey || (n.level === 'task' && record?.id === n.id)} grid={panelOpen ? GRID_NARROW : GRID} />
            {n.level === 'block' && ideasOpen.has(n.id) && <IdeaList block={n.id} cut={cut} />}
            {expanded.has(keyOf(n)) && renderLevel(keyOf(n), n, depth + 1)}
          </React.Fragment>
        ))}
        {lv.loading && <div className="text-[11px] text-muted-foreground py-1" style={{ paddingLeft: depth * 18 + 28 }}>loading…</div>}
        {lv.error && <div className="text-[11px] text-rose-400 py-1" style={{ paddingLeft: depth * 18 + 28 }}>{whyWords(lv.error) || 'The roadmap could not be read.'}</div>}
        {!lv.loading && lv.next_offset != null && (
          <button type="button" onClick={() => more(parent)} data-load-more={key}
            className="text-[11px] text-muted-foreground hover:text-foreground py-1" style={{ paddingLeft: depth * 18 + 28 }}>
            load more ({lv.children.length} of {lv.total})
          </button>
        )}
      </>
    );
  };

  const root = levels[ROOT];
  const filtered = Boolean(flag);
  const targetLevel = levels[targetKey];
  return (
    <div data-visual="panel" data-panel-open={(panelOpen && (loaded || !featureId)) || undefined} className="roadmap-map-shell flex-1 flex min-h-0 min-w-0">
    <div ref={mapRef} onFocusCapture={e => { returnFocus.current = e.target; }} className="flex-1 flex flex-col min-h-0 min-w-0" data-roadmap-map="" data-records-only={recordsOnly || undefined}>
      <div data-map-toolbar="" className="flex items-center gap-3 px-3 py-2 border-b border-border text-[11px]">
        <span className="font-medium">Roadmap map</span>
        <ExpandVisual name="Roadmap map" />
        <span className="text-muted-foreground">{root?.total != null ? countWord(root.total, 'blocks') : ''}</span>
        <div className="flex-1" />
        <div className="map-find-control">
        <label className="text-muted-foreground" htmlFor="roadmap-map-find">Find</label>
        <input id="roadmap-map-find" type="search" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onFindKey}
          placeholder="id or title, whole roadmap" aria-label="find an id or title on the whole roadmap" aria-controls="roadmap-map-find-results"
          maxLength={200} data-roadmap-search="" className="h-6 w-56 rounded border border-border bg-background px-1.5 text-[11px]" />
        </div>
        {!recordsOnly && <div className="map-filter-control">
        <span className="text-muted-foreground" data-filter-scope="" title="The drift filter applies to the level you opened last">
          {filtered ? `${targetLevel?.total ?? '…'} match in ` : 'Filter '}{target ? `${target.id} ${CHILD_WORD[target.level]}` : 'blocks'}:
        </span>
        <select value={flag} onChange={(e) => setFlag(e.target.value)} aria-label="drift filter" data-roadmap-flag=""
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          <option value="">all drift</option>
          {FLAG_KEYS.map((f) => <option key={f} value={f}>{FLAG_SHORT[f]}</option>)}
        </select>
        </div>}
        <div className="map-sort-control">
        <label className="text-muted-foreground" htmlFor="roadmap-map-sort">Sort</label>
        <select id="roadmap-map-sort" value={sort} onChange={(e) => { go({ node: null, open: [] }); setSort(e.target.value); }}
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          {Object.entries(SORT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        </div>
      </div>
      <div id="roadmap-map-find-results">
        <RoadmapFindResults find={find} active={findActive} onChoose={chooseMatch} onHover={setFindActive} />
      </div>
      <NotParsedLine notParsed={root?.not_parsed} />
      {gone && <div className="px-3 py-1 border-b border-border text-[11px] text-amber-400" data-map-gone={gone.id}>{gone.id} {gone.why}</div>}
      <div data-map-header="" className={cn(panelOpen ? GRID_NARROW : GRID, 'px-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border')}>
        <span className="pl-5">id, title</span><span>status</span><span>{recordsOnly ? 'Breakdown' : 'below / verdict'}</span><span className="text-right">open</span><span>drift</span><span className="text-right">ideas</span>
      </div>
      <ScrollArea className="flex-1">{renderLevel(ROOT, null, 0)}</ScrollArea>
    </div>
    {record && (
      <UnitRecordPanel id={record.id} subject={record} initialFile={record.file} folderPath={record.folderPath} onClose={closeRecord}
        onShowDay={onShowDay} onOpenBoard={onOpenBoard} boardNeedsLane className="w-[420px] shrink-0 border-l border-sky-500" />
    )}
    {showBlock && !record && !featureId && (
      <BlockPanel key={blockId} id={blockId} node={nodeRow} onClose={closeRecord}
        onUnit={(u) => (nav?.openUnit ? nav.openUnit(u.id) : openRecord({ id: u.id, source_path: null }))}
        onDrift={(kind) => driftOnBlock(nodeRow, kind)}
        onShowDay={nav?.openView ? () => showBlockOnDay(blockId, nav.openView) : null}
        className="w-[420px] shrink-0 border-l border-sky-500" />
    )}
    {featureId && !record && loaded && (
      <FeaturePanel key={featureId} id={featureId} cut={cut} node={nodeRow} onUnit={openRecord} onClose={closeRecord}
        className="w-[420px] shrink-0 border-l border-sky-500" />
    )}
    </div>
  );
}
