/**
 * RoadmapMapView.jsx — Way B of COMP-ROADMAP-SCREEN-TWO-WAYS-1: a new roadmap page on GET /api/roadmap/map.
 * One row component (MapRow) for all three levels, block, feature, task: status, counts, drift flags, and on a
 * block the idea count as one small number that opens a per-cluster count list (never a row per idea).
 * Children load when a row opens, a page at a time; the whole tree is never in the browser.
 */
import React, { useCallback, useState } from 'react';
import { ChevronRight, ChevronDown, Lightbulb } from 'lucide-react';
import { Badge } from '@/components/ui/badge.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { cn } from '@/lib/utils.js';
import { useRoadmapLevels, keyOf, ROOT } from '@/lib/useRoadmapLevels.js';
import { SORT_LABELS, FLAG_SHORT, fetchBlockIdeas } from '@/lib/roadmapMapClient.js';

const STATUS_TONE = {
  BLOCKED: 'text-rose-400', IN_PROGRESS: 'text-blue-400', PARTIAL: 'text-sky-400', PLANNED: 'text-slate-300',
  PARKED: 'text-slate-500', COMPLETE: 'text-emerald-400', SUPERSEDED: 'text-violet-400', KILLED: 'text-slate-600',
};
const SHORT = { PLANNED: 'PL', IN_PROGRESS: 'IP', PARTIAL: 'PA', BLOCKED: 'BL', COMPLETE: 'CO', SUPERSEDED: 'SU', PARKED: 'PK', KILLED: 'KI' };
const CHILD_WORD = { block: 'features', feature: 'tasks' };
const GRID = 'grid grid-cols-[minmax(0,1fr)_6.5rem_11rem_4rem_minmax(6rem,12rem)_3rem] items-center gap-2';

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

/** One row, every level. */
export function MapRow({ node, depth, expanded, onToggle, ideasOpen, onIdeas }) {
  const flags = Object.entries(node.flags ?? {});
  const canOpen = node.children > 0;
  const byStatus = Object.entries(node.by_status ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <div className={cn(GRID, 'px-2 py-[3px] text-[12px] border-b border-border/30 hover:bg-accent/5')}
      data-map-row={node.level} data-node-id={node.id}>
      <div className="flex items-center gap-1 min-w-0" style={{ paddingLeft: depth * 18 }}>
        <button type="button" aria-label={expanded ? 'close' : 'open'} onClick={() => canOpen && onToggle(node)}
          className={cn('w-4 h-4 shrink-0 flex items-center justify-center text-muted-foreground', !canOpen && 'invisible')}>
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{node.id}</span>
        <span className={cn('truncate', node.level === 'block' && 'font-medium')} title={node.title}>{node.title}</span>
        {node.not_sure && <Badge variant="outline" className="h-4 px-1 text-[9px] text-amber-400 shrink-0" title={node.not_sure}>not sure</Badge>}
      </div>
      <span className={cn('text-[11px]', STATUS_TONE[node.status])}>{node.status.toLowerCase().replace('_', ' ')}</span>
      <span className="text-[11px] text-muted-foreground truncate" title={byStatus.map(([s, n]) => `${s} ${n}`).join(', ')}>
        {node.level === 'task' ? (node.verdict ?? 'no verdict') : `${node.children} ${CHILD_WORD[node.level]}${byStatus.length ? ': ' : ''}${byStatus.slice(0, 3).map(([s, n]) => `${SHORT[s] ?? s} ${n}`).join(' ')}`}
      </span>
      <span className="text-[11px] tabular-nums text-muted-foreground text-right">{node.open_tasks ? `${node.open_tasks} open` : ''}</span>
      <span className="flex gap-1 min-w-0 overflow-hidden">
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

export default function RoadmapMapView() {
  const [sort, setSort] = useState('file');
  const { levels, open, more } = useRoadmapLevels(sort);
  const [expanded, setExpanded] = useState(() => new Set());
  const [ideasOpen, setIdeasOpen] = useState(() => new Set());

  const toggle = useCallback((node) => {
    const k = keyOf(node);
    setExpanded((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else { n.add(k); open(node); } return n; });
  }, [open]);
  const toggleIdeas = useCallback((node) => {
    setIdeasOpen((prev) => { const n = new Set(prev); if (n.has(node.id)) n.delete(node.id); else n.add(node.id); return n; });
  }, []);

  const renderLevel = (key, parent, depth) => {
    const lv = levels[key];
    if (!lv) return null;
    return (
      <>
        {lv.children.map((n) => (
          <React.Fragment key={keyOf(n)}>
            <MapRow node={n} depth={depth} expanded={expanded.has(keyOf(n))} onToggle={toggle}
              ideasOpen={ideasOpen.has(n.id)} onIdeas={toggleIdeas} />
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
  return (
    <div className="flex-1 flex flex-col min-h-0" data-roadmap-way="b">
      <div className="flex items-center gap-3 px-3 py-2 border-b border-border text-[11px]">
        <span className="font-medium">Roadmap map</span>
        <span className="text-muted-foreground">{root?.total != null ? `${root.total} blocks` : ''}</span>
        <div className="flex-1" />
        <label className="text-muted-foreground" htmlFor="roadmap-map-sort">Sort:</label>
        <select id="roadmap-map-sort" value={sort} onChange={(e) => { setExpanded(new Set()); setSort(e.target.value); }}
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          {Object.entries(SORT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className={cn(GRID, 'px-2 py-1 text-[10px] uppercase tracking-wide text-muted-foreground border-b border-border')}>
        <span className="pl-5">id, title</span><span>status</span><span>below / verdict</span><span className="text-right">open</span><span>drift</span><span className="text-right">ideas</span>
      </div>
      <ScrollArea className="flex-1">{renderLevel(ROOT, null, 0)}</ScrollArea>
    </div>
  );
}
