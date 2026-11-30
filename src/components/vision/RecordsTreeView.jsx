/**
 * RecordsTreeView.jsx — Way A of COMP-ROADMAP-SCREEN-TWO-WAYS-1: the existing Items list (TreeView's row, toolbar
 * look and expand/collapse) shown the roadmap records through GET /api/roadmap/map. Children load when a row opens,
 * a page at a time with a "load more" row; the whole tree is never built in the browser.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { TreeItem } from './TreeView.jsx';
import { useRoadmapLevels, keyOf, ROOT } from '@/lib/useRoadmapLevels.js';
import { SORT_LABELS, FLAG_SHORT } from '@/lib/roadmapMapClient.js';

const CHILD_WORD = { block: 'features', feature: 'tasks' };

function Meta({ node }) {
  const flags = Object.entries(node.flags ?? {});
  return (
    <span className="flex items-center gap-2 shrink-0 text-[10px] text-muted-foreground">
      {node.not_sure && <span title={node.not_sure} className="text-amber-400">not sure</span>}
      {node.level !== 'task' && <span>{node.children} {CHILD_WORD[node.level]}</span>}
      {node.open_tasks > 0 && <span>{node.open_tasks} open</span>}
      {flags.length > 0 && (
        <span className="text-rose-400" title={flags.map(([f, n]) => `${f}: ${n}`).join('\n')}>
          drift {node.drift}{node.level !== 'block' && flags.length === 1 ? ` (${FLAG_SHORT[flags[0][0]]})` : ''}
        </span>
      )}
      {node.ideas && (
        <span className="flex items-center gap-0.5 text-amber-300" title={`${node.ideas.count} ideas in ${node.ideas.clusters} clusters`}>
          <Lightbulb className="h-3 w-3" />{node.ideas.count}
        </span>
      )}
      <span className="w-20 text-right">{node.status.toLowerCase().replace('_', ' ')}</span>
    </span>
  );
}

export default function RecordsTreeView() {
  const [sort, setSort] = useState('file');
  const { levels, open, more } = useRoadmapLevels(sort);
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [selected, setSelected] = useState(null);

  const nodesByKey = useMemo(() => {
    const m = new Map();
    for (const lv of Object.values(levels)) for (const n of lv.children) m.set(keyOf(n), n);
    return m;
  }, [levels]);

  const onToggle = useCallback((key) => {
    const node = nodesByKey.get(key);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else { next.add(key); if (node) open(node); }
      return next;
    });
  }, [nodesByKey, open]);

  // Build only the opened part, as TreeView items (lowercase status, `_children`, a load-more row per page).
  const items = useMemo(() => {
    const toItems = (key, parent) => {
      const lv = levels[key];
      if (!lv) return [];
      const out = lv.children.map((n) => ({
        id: keyOf(n), title: `${n.id}  ${n.title}`, type: n.level, status: n.status.toLowerCase(),
        _canExpand: n.children > 0, _meta: <Meta node={n} />,
        _children: expandedIds.has(keyOf(n)) ? toItems(keyOf(n), n) : [],
      }));
      if (lv.loading) out.push({ id: `${key}:loading`, title: 'loading…', _loadMore: () => {} });
      else if (lv.error) out.push({ id: `${key}:error`, title: `could not load: ${lv.error}`, _loadMore: () => (parent ? more(parent) : more(null)) });
      else if (lv.next_offset != null) out.push({ id: `${key}:more`, title: `load more (${lv.children.length} of ${lv.total})`, _loadMore: () => more(parent) });
      return out;
    };
    return toItems(ROOT, null);
  }, [levels, expandedIds, more]);

  const root = levels[ROOT];
  return (
    <div className="flex-1 flex flex-col min-h-0" data-roadmap-way="a">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border text-[11px]">
        <span className="text-muted-foreground">Roadmap records</span>
        <span className="text-muted-foreground">{root?.total != null ? `${root.total} blocks` : ''}</span>
        <div className="flex-1" />
        <label className="text-muted-foreground" htmlFor="records-tree-sort">Sort:</label>
        <select id="records-tree-sort" value={sort} onChange={(e) => { setExpandedIds(new Set()); setSort(e.target.value); }}
          className="h-6 rounded border border-border bg-background px-1 text-[11px]">
          {Object.entries(SORT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button type="button" onClick={() => setExpandedIds(new Set())}
          className="text-[10px] px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent/10">Collapse</button>
      </div>
      {/* A plain scroller: the ScrollArea's table-display viewport lets long titles push the counts off screen. */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className="py-1">
          {items.map((item) => (
            <TreeItem key={item.id} item={item} children={item._children || []} depth={0}
              selectedItemId={selected} onSelect={setSelected} onToggle={onToggle} expandedIds={expandedIds} />
          ))}
        </div>
      </div>
    </div>
  );
}
