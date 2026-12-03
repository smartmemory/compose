/**
 * RoadmapMapView.jsx — the roadmap map page (COMP-ROADMAP-SCREEN-TWO-WAYS-1 Way B, carried forward by COMP-ROADMAP-SCREEN-MAP-FINISH-1)
 * on GET /api/roadmap/map.
 * One row component (MapRow) for all three levels, block, feature, task: status, counts, drift flags, and on a
 * block the idea count as one small number that opens a per-cluster count list (never a row per idea).
 * Children load when a row opens, a page at a time; the whole tree is never in the browser.
 * COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: a task row's id and title open the unit's record in a side panel beside the Map
 * (shared/UnitRecordPanel.jsx, the one Day uses); its verdict opens the same panel with the report shown. One panel at a
 * time; the Map keeps its open rows and scroll. The task's folder "open" moved from the row to the panel's bottom row.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, ChevronDown, Lightbulb } from 'lucide-react';
import EntityLink from '@/components/shared/EntityLink.jsx';
import { Badge } from '@/components/ui/badge.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { cn } from '@/lib/utils.js';
import { useRoadmapLevels, keyOf, ROOT } from '@/lib/useRoadmapLevels.js';
import { SORT_LABELS, FLAG_SHORT, FLAG_KEYS, countWord, fetchBlockIdeas } from '@/lib/roadmapMapClient.js';
import { useNavigation } from '@/lib/navigation.jsx';
import UnitRecordPanel from '@/components/shared/UnitRecordPanel.jsx';
import { REPORT_FILE } from '@/components/cockpit/ops/looks/UnitRecord.jsx';

const STATUS_TONE = {
  BLOCKED: 'text-rose-400', IN_PROGRESS: 'text-blue-400', PARTIAL: 'text-sky-400', PLANNED: 'text-slate-300',
  PARKED: 'text-slate-500', COMPLETE: 'text-emerald-400', SUPERSEDED: 'text-violet-400', KILLED: 'text-slate-600',
};
const SHORT = { PLANNED: 'PL', IN_PROGRESS: 'IP', PARTIAL: 'PA', BLOCKED: 'BL', COMPLETE: 'CO', SUPERSEDED: 'SU', PARKED: 'PK', KILLED: 'KI' };
const CHILD_WORD = { block: 'features', feature: 'tasks' };
const GRID = 'grid grid-cols-[minmax(0,1fr)_5.5rem_9rem_3.5rem_10rem_3rem] items-start gap-2';
// With the record panel open beside it the Map is ~420 px narrower: the side columns shrink so the title column stays readable.
const GRID_NARROW = 'grid grid-cols-[minmax(0,1fr)_4.5rem_7rem_3rem_6rem_2.5rem] items-start gap-1.5';

function IdeaList({ block }) {
  const [state, setState] = useState({ loading: true });
  React.useEffect(() => {
    let live = true;
    fetchBlockIdeas(block).then((b) => live && setState({ body: b }), (e) => live && setState({ error: String(e.message ?? e) }));
    return () => { live = false; };
  }, [block]);
  if (state.loading) return <div className="pl-8 py-1 text-[11px] text-muted-foreground">loading ideas…</div>;
  if (state.error) return <div className="pl-8 py-1 text-[11px] text-rose-400">{state.error}</div>;
  return (
    <div className="ml-8 my-1 max-h-48 overflow-auto rounded border border-border/60 text-[11px]" data-idea-list={block}>
      {state.body.clusters.map((c) => (
        <div key={`${c.line}:${c.cluster}`} className="flex gap-2 px-2 py-0.5 border-b border-border/30 last:border-0">
          <span className="w-8 text-right tabular-nums text-amber-300">{c.ideas}</span>
          <span className="w-14 text-muted-foreground tabular-nums">{c.new} new</span>
          <span className="truncate" title={c.cluster}>{c.cluster}</span>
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
export function MapRow({ node, depth, expanded, onToggle, ideasOpen, onIdeas, onRecord = null, recordOpen = false, grid = GRID }) {
  const isTask = node.level === 'task' && Boolean(onRecord);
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
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{node.id}</span>
            <span className="min-w-[8rem] flex-1 line-clamp-2 break-words underline-offset-2 hover:underline" data-map-title="">{node.title}</span>
          </button>
        ) : (
          <>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{node.id}</span>
            <span className={cn('min-w-[8rem] flex-1 line-clamp-2 break-words', node.level === 'block' && 'font-medium')} title={node.title} data-map-title="">{node.title}</span>
          </>
        )}
        {node.not_sure && <Badge variant="outline" className="h-4 px-1 text-[9px] text-amber-400 shrink-0" title={node.not_sure}>not sure</Badge>}
      </div>
        {node.level !== 'block' && <div className="pl-5"><SourceLine node={node} noOpen={isTask} /></div>}
      </div>
      <span className={cn('text-[11px]', STATUS_TONE[node.status])}>{node.status.toLowerCase().replace('_', ' ')}</span>
      <span className="text-[11px] text-muted-foreground truncate" title={byStatus.map(([s, n]) => `${s} ${n}`).join(', ')}>
        {isTask && node.verdict
          ? <button type="button" onClick={() => onRecord(node, REPORT_FILE)} data-verdict-for={node.id} title={`open the report of ${node.id} beside the map`}
              className="max-w-full truncate text-left text-sky-400 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 rounded">{node.verdict}</button>
          : node.level === 'task' ? (node.verdict ?? 'no verdict') : `${countWord(node.children, CHILD_WORD[node.level])}${byStatus.length ? ': ' : ''}${byStatus.slice(0, 3).map(([s, n]) => `${SHORT[s] ?? s} ${n}`).join(' ')}`}
      </span>
      <span className="text-[11px] tabular-nums text-muted-foreground text-right">{node.open_tasks ? `${node.open_tasks} open` : ''}</span>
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
            title={`${node.ideas.count} ideas in ${node.ideas.clusters} clusters`}
            className={cn('inline-flex items-center gap-0.5 rounded px-1 text-[10px] text-amber-300 hover:bg-amber-500/10', ideasOpen && 'bg-amber-500/10')}>
            <Lightbulb className="h-3 w-3" />{node.ideas.count}
          </button>
        )}
      </span>
    </div>
  );
}

const NO_FILTER = { flag: '', q: '' };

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
          <li key={`${r.line}:${r.reason}`} className="truncate" title={r.text ?? ''}>
            line {r.line} · {r.reason} · {r.id ?? '(no id)'}{r.text ? ` · ${r.text}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function RoadmapMapView() {
  const [sort, setSort] = useState('file');
  const { levels, open, more, setFilter } = useRoadmapLevels(sort);
  const [expanded, setExpanded] = useState(() => new Set());
  const [ideasOpen, setIdeasOpen] = useState(() => new Set());
  // The filter applies to one level, the one the reader last opened (the block level while nothing is open).
  const [target, setTarget] = useState(null); // node whose children are filtered; null = blocks
  const [flag, setFlag] = useState('');
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const prevTarget = React.useRef(null);
  const openedNodes = React.useRef(new Map()); // level key -> node, for the nodes opened so far (to fall back to a parent)

  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t); }, [text]);
  // A new sort drops every level: forget the target and the expansion with it (the filter text stays).
  useEffect(() => { prevTarget.current = null; openedNodes.current.clear(); setTarget(null); }, [sort]);

  const targetKey = target ? keyOf(target) : ROOT;
  useEffect(() => {
    const prevKey = prevTarget.current ? keyOf(prevTarget.current) : ROOT;
    if (prevKey !== targetKey) setFilter(prevTarget.current, NO_FILTER);
    prevTarget.current = target;
    setFilter(target, { flag, q });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `target` is represented by targetKey
  }, [flag, q, targetKey, setFilter]);

  const toggle = useCallback((node) => {
    const k = keyOf(node);
    if (expanded.has(k)) {
      setExpanded((prev) => { const n = new Set(prev); n.delete(k); return n; });
      // closing the level the filter sits on moves it to the parent level if that is still open, else to the blocks
      setTarget((t) => (t && keyOf(t) === k ? (expanded.has(`block:${node.parent}`) ? openedNodes.current.get(`block:${node.parent}`) ?? null : null) : t));
    } else {
      openedNodes.current.set(k, node);
      setExpanded((prev) => new Set(prev).add(k));
      open(node);
      setTarget(node);
    }
  }, [expanded, open]);
  const toggleIdeas = useCallback((node) => {
    setIdeasOpen((prev) => { const n = new Set(prev); if (n.has(node.id)) n.delete(node.id); else n.add(node.id); return n; });
  }, []);

  // COMP-USABILITY-S1-UNIT-RECORD-FROM-MAP: one record panel at a time beside the Map; a second click switches it.
  const [record, setRecord] = useState(null); // {id, file, folderPath} | null
  // Opening or closing the panel narrows or widens every row, so rows change height: keep the reader's place by holding the
  // top visible row at the same spot on screen across that change (a plain scrollTop would drift or be clamped).
  const mapRef = useRef(null);
  const anchor = useRef(null);
  const panelOpen = Boolean(record);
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
  const openRecord = useCallback((node, file = null) => {
    if (!openNow.current) takeAnchor();
    setRecord({ id: node.id, file, folderPath: node.source_path ?? null });
  }, [takeAnchor]);
  const closeRecord = useCallback(() => { takeAnchor(); setRecord(null); }, [takeAnchor]);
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
              ideasOpen={ideasOpen.has(n.id)} onIdeas={toggleIdeas} onRecord={openRecord} recordOpen={record?.id === n.id} grid={record ? GRID_NARROW : GRID} />
            {n.level === 'block' && ideasOpen.has(n.id) && <IdeaList block={n.id} />}
            {expanded.has(keyOf(n)) && renderLevel(keyOf(n), n, depth + 1)}
          </React.Fragment>
        ))}
        {lv.loading && <div className="text-[11px] text-muted-foreground py-1" style={{ paddingLeft: depth * 18 + 28 }}>loading…</div>}
        {lv.error && <div className="text-[11px] text-rose-400 py-1" style={{ paddingLeft: depth * 18 + 28 }}>could not load: {lv.error}</div>}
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
  const filtered = Boolean(flag || q.trim());
  const targetLevel = levels[targetKey];
  return (
    <div className="flex-1 flex min-h-0 min-w-0">
    <div ref={mapRef} className="flex-1 flex flex-col min-h-0 min-w-0" data-roadmap-map="">
      <div className="flex items-center gap-3 px-3 py-2 border-b border-border text-[11px]">
        <span className="font-medium">Roadmap map</span>
        <span className="text-muted-foreground">{root?.total != null ? countWord(root.total, 'blocks') : ''}</span>
        <div className="flex-1" />
        <span className="text-muted-foreground" data-filter-scope="" title="The filter applies to the level you opened last">
          {filtered ? `${targetLevel?.total ?? '…'} match in ` : 'Filter '}{target ? `${target.id} ${CHILD_WORD[target.level]}` : 'blocks'}:
        </span>
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="id or title" aria-label="search id or title"
          maxLength={200} data-roadmap-search="" className="h-6 w-40 rounded border border-border bg-background px-1.5 text-[11px]" />
        <select value={flag} onChange={(e) => setFlag(e.target.value)} aria-label="drift filter" data-roadmap-flag=""
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          <option value="">all drift</option>
          {FLAG_KEYS.map((f) => <option key={f} value={f}>{FLAG_SHORT[f]}</option>)}
        </select>
        <label className="text-muted-foreground" htmlFor="roadmap-map-sort">Sort:</label>
        <select id="roadmap-map-sort" value={sort} onChange={(e) => { setExpanded(new Set()); setSort(e.target.value); }}
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          {Object.entries(SORT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <NotParsedLine notParsed={root?.not_parsed} />
      <div className={cn(record ? GRID_NARROW : GRID, 'px-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border')}>
        <span className="pl-5">id, title</span><span>status</span><span>below / verdict</span><span className="text-right">open</span><span>drift</span><span className="text-right">ideas</span>
      </div>
      <ScrollArea className="flex-1">{renderLevel(ROOT, null, 0)}</ScrollArea>
    </div>
    {record && (
      <UnitRecordPanel id={record.id} initialFile={record.file} folderPath={record.folderPath} onClose={closeRecord}
        onShowDay={onShowDay} onOpenBoard={onOpenBoard} boardNeedsLane className="w-[420px] shrink-0 border-l border-sky-500" />
    )}
    </div>
  );
}
