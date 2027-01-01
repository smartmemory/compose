import ExpandVisual from '../ExpandVisual.jsx';
import { scrollBehavior } from '../../lib/motion.js';
import { itemFeatureCode } from '../cockpit/focusedFeature.js';
import React, { useState, useMemo, useCallback, useContext } from 'react';
import { cn } from '@/lib/utils.js';
import { Badge } from '@/components/ui/badge.jsx';
import { Input } from '@/components/ui/input.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { ChevronRight, ChevronDown, Search, X, Plus } from 'lucide-react';
import { TYPE_COLORS, STATUS_COLORS } from './constants.js';
import ConfidenceDots from './ConfidenceDots.jsx';
import { VisionChangesContext } from './VisionChangesContext.js';
import EmptyState from './shared/EmptyState.jsx';
import useKeptFilter from '../../lib/useKeptFilter.js';
import { itemCode, itemTitle, notHereWords } from '../../../lib/item-record.js';

// ─── Filter presets ──────────────────────────────────────────────────────────

const STATUS_FILTERS = [
  { key: 'all',     label: 'All',     statuses: null },
  { key: 'active',  label: 'Active',  statuses: ['planned', 'ready', 'in_progress', 'review'] },
  { key: 'done',    label: 'Done',    statuses: ['complete'] },
  { key: 'blocked', label: 'Blocked', statuses: ['blocked', 'parked'] },
];

const TYPE_FILTERS = [
  { key: 'all',     label: 'All' },
  { key: 'feature', label: 'Feature' },
  { key: 'task',    label: 'Task' },
  { key: 'track',   label: 'Track' },
];

// ─── Toolbar button (matches GraphView FilterBtn) ───────────────────────────

function FilterBtn({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className="text-[11px]"
      style={{
        padding: '2px 7px',
        borderRadius: 4,
        cursor: 'pointer',
        transition: 'all 0.15s',
        border: `1px solid ${active ? 'hsl(var(--primary))' : 'hsl(var(--border))'}`,
        background: active ? 'hsl(var(--primary))' : 'hsl(var(--muted))',
        color: active ? 'hsl(var(--primary-foreground))' : 'hsl(var(--foreground))',
      }}
    >
      {children}
    </button>
  );
}

function TreeItem({ item, children, depth, selectedItemId, onSelect, onKeyOpen, onOpenDoc, onToggle, expandedIds }) {
  const hasChildren = children.length > 0;
  const isExpanded = expandedIds.has(item.id);
  const isSelected = selectedItemId === item.id;
  const typeColor = TYPE_COLORS[item.type] || TYPE_COLORS.task;
  const statusColor = STATUS_COLORS[item.status] || STATUS_COLORS.planned;
  const { newIds, changedIds } = useContext(VisionChangesContext);
  const isNew = newIds.has(item.id);
  const isChanged = changedIds.has(item.id);

  return (
    <div>
      <div
        data-item-id={item.id}
        aria-current={isSelected ? 'true' : undefined}
        tabIndex={0}
        role="group"
        aria-label={itemTitle(item)}
        onClick={() => { onKeyOpen(null); onSelect(item.id); }}
        onKeyDown={(e) => {
          // The row's own Enter only: a control inside the row keeps its keys.
          if (e.key !== 'Enter' || e.target !== e.currentTarget || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
          e.preventDefault();
          onKeyOpen(item.id);
          onSelect(item.id);
        }}
        onDoubleClick={() => onOpenDoc?.(item.id)}
        className={cn(
          'flex items-center gap-1.5 py-1 px-2 cursor-pointer transition-colors rounded-md',
          'hover:bg-accent/5',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
          isSelected && 'bg-accent/10',
          isNew && 'bg-green-500/5 border-l-2 border-l-green-500',
          isChanged && !isNew && 'bg-amber-500/5 border-l-2 border-l-amber-500',
        )}
        style={{ paddingLeft: `${depth * 20 + 8}px` }}
      >
        {/* Expand toggle */}
        <button
          aria-label={hasChildren ? (isExpanded ? 'Hide' : 'Show') + ' what is inside ' + itemTitle(item) : undefined}
          aria-expanded={hasChildren ? isExpanded : undefined}
          onClick={(e) => {
            e.stopPropagation();
            if (hasChildren) onToggle(item.id);
          }}
          className={cn(
            'shrink-0 w-4 h-4 flex items-center justify-center rounded',
            hasChildren ? 'text-muted-foreground hover:text-foreground' : 'invisible'
          )}
        >
          {hasChildren && (
            isExpanded
              ? <ChevronDown className="h-3.5 w-3.5" />
              : <ChevronRight className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Status dot */}
        <div
          className="w-2 h-2 rounded-full shrink-0"
          style={{ background: statusColor }}
        />

        {/* Type badge */}
        <span
          className="text-[9px] uppercase tracking-wider shrink-0 min-w-12 pr-1"
          style={{ color: typeColor }}
        >
          {item.type}
        </span>

        {/* Title */}
        <span className={cn(
          'text-sm text-foreground truncate flex-1',
          item.status === 'killed' && 'line-through opacity-50'
        )}>
          {itemTitle(item)}
        </span>

        {item.notHere && (
          <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 shrink-0" title={notHereWords(itemCode(item))}>not in this checkout</Badge>
        )}

        {/* Confidence */}
        <ConfidenceDots level={item.confidence || 0} />

        {/* Phase badge */}
        {item.phase && (
          <Badge variant="outline" className="text-[9px] px-1 py-0 h-3.5 shrink-0">
            {item.phase}
          </Badge>
        )}
      </div>

      {/* Children */}
      {hasChildren && isExpanded && (
        <div>
          {children.map(child => (
            <TreeItem
              key={child.id}
              item={child}
              children={child._children || []}
              depth={depth + 1}
              selectedItemId={selectedItemId}
              onSelect={onSelect}
              onKeyOpen={onKeyOpen}
              onOpenDoc={onOpenDoc}
              onToggle={onToggle}
              expandedIds={expandedIds}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function TreeView({ items, connections, selectedItemId, onSelect, onOpenDoc, onCreate, onCreateFeature, isEmptyProject, featureCode, focusActive }) {
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useKeptFilter(['items', 'search']);
  const [statusFilter, setStatusFilter] = useKeptFilter(['items', 'status'], 'all');
  const [typeFilter, setTypeFilter] = useKeptFilter(['items', 'type'], 'all');

  const onToggle = useCallback((id) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // Filter items by status, type, and search query
  const searchedItems = useMemo(() => {
    let result = items;

    // Status filter
    const statusPreset = STATUS_FILTERS.find(f => f.key === statusFilter);
    if (statusPreset?.statuses) {
      result = result.filter(i => statusPreset.statuses.includes(i.status || 'planned'));
    }

    // Type filter
    if (typeFilter !== 'all') {
      result = result.filter(i => i.type === typeFilter);
    }

    // Search filter
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(i =>
        (itemTitle(i) || '').toLowerCase().includes(q) ||
        (itemCode(i) || '').toLowerCase().includes(q) ||
        (i.title || '').toLowerCase().includes(q) ||
        (i.description || '').toLowerCase().includes(q) ||
        (i.type || '').toLowerCase().includes(q) ||
        (i.phase || '').toLowerCase().includes(q)
      );
    }

    // COMP-UX-2a: Feature focus filter
    if (focusActive && featureCode) {
      // COMP-UI-AUDIT-FIXES-1 (row 24): stored code only, no title substring match.
      result = result.filter(i => itemFeatureCode(i) === featureCode);
    }

    return result;
  }, [items, searchQuery, statusFilter, typeFilter, focusActive, featureCode]);

  // Build tree from connections:
  //   informs:  A informs B  → B.parent = A  (child consumes parent's output)
  //   supports: A supports B → A.parent = B  (evidence sits under what it supports)
  //   blocks:   A blocks B   → A.parent = B  (blocker is sub-problem of the blocked)
  const tree = useMemo(() => {
    const itemIds = new Set(searchedItems.map(i => i.id));
    const byId = new Map();
    for (const item of searchedItems) {
      byId.set(item.id, { ...item, _children: [] });
    }

    // Derive parentId from connections (first match wins)
    const parentOf = new Map();
    for (const conn of connections) {
      if (!itemIds.has(conn.fromId) || !itemIds.has(conn.toId)) continue;

      if (conn.type === 'informs') {
        // A informs B → B is child of A
        if (!parentOf.has(conn.toId)) parentOf.set(conn.toId, conn.fromId);
      } else if (conn.type === 'supports') {
        // A supports B → A is child of B
        if (!parentOf.has(conn.fromId)) parentOf.set(conn.fromId, conn.toId);
      } else if (conn.type === 'blocks') {
        // A blocks B → A is child of B
        if (!parentOf.has(conn.fromId)) parentOf.set(conn.fromId, conn.toId);
      }
    }

    // Also use parentId field if present (explicit hierarchy takes priority)
    for (const item of items) {
      if (item.parentId && byId.has(item.parentId)) {
        parentOf.set(item.id, item.parentId);
      }
    }

    // Detect cycles: walk up from each node, if we revisit → break it
    for (const [childId] of parentOf) {
      const visited = new Set();
      let cur = childId;
      while (cur && parentOf.has(cur)) {
        if (visited.has(cur)) { parentOf.delete(cur); break; }
        visited.add(cur);
        cur = parentOf.get(cur);
      }
    }

    // Build tree
    const roots = [];
    for (const item of byId.values()) {
      const pid = parentOf.get(item.id);
      if (pid && byId.has(pid)) {
        byId.get(pid)._children.push(item);
      } else {
        roots.push(item);
      }
    }

    // Sort children by confidence ascending (lowest first = needs attention)
    const sortChildren = (nodes) => {
      nodes.sort((a, b) => (a.confidence || 0) - (b.confidence || 0));
      for (const node of nodes) {
        if (node._children.length > 0) sortChildren(node._children);
      }
    };
    sortChildren(roots);

    return roots;
  }, [searchedItems, connections]);

  // Auto-expand roots on first render, expand all when searching
  React.useEffect(() => {
    if (searchQuery) {
      // Expand everything when searching so matches are visible
      const all = new Set();
      const walk = (nodes) => {
        for (const n of nodes) {
          if (n._children.length > 0) { all.add(n.id); walk(n._children); }
        }
      };
      walk(tree);
      setExpandedIds(all);
    } else if (expandedIds.size === 0 && tree.length > 0) {
      setExpandedIds(new Set(tree.map(r => r.id)));
    }
  }, [tree, searchQuery]);

  const treeRoot = React.useRef(null);
  const searchInput = React.useRef(null);

  // A row opened from the keyboard takes focus again when its detail closes and nothing else holds focus.
  const keyOpened = React.useRef(null);
  const setKeyOpened = useCallback((id) => { keyOpened.current = id; }, []);
  React.useEffect(() => {
    const id = keyOpened.current;
    if (selectedItemId || !id) return;
    keyOpened.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const rows = treeRoot.current?.querySelectorAll('[data-item-id]') ?? [];
    const opener = Array.from(rows).find((row) => row.dataset.itemId === id);
    (opener ?? searchInput.current)?.focus();
  }, [selectedItemId]);

  // COMP-UX-1e: Scroll to selected item and expand its parent chain
  React.useEffect(() => {
    if (!selectedItemId || tree.length === 0) return;
    // Find ancestors to expand
    const ancestors = [];
    const findPath = (nodes, target) => {
      for (const n of nodes) {
        if (n.id === target) return true;
        if (n._children.length > 0 && findPath(n._children, target)) {
          ancestors.push(n.id);
          return true;
        }
      }
      return false;
    };
    findPath(tree, selectedItemId);
    if (ancestors.length > 0) {
      setExpandedIds(prev => {
        const next = new Set(prev);
        for (const id of ancestors) next.add(id);
        return next;
      });
    }
    // Scroll after a tick so the DOM has expanded
    const frame = requestAnimationFrame(() => {
      const el = treeRoot.current?.querySelector('[data-item-id][aria-current="true"]');
      el?.scrollIntoView?.({ block: 'center', behavior: scrollBehavior() });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedItemId, tree]);

  const expandAll = useCallback(() => {
    const all = new Set();
    const walk = (nodes) => {
      for (const n of nodes) {
        if (n._children.length > 0) {
          all.add(n.id);
          walk(n._children);
        }
      }
    };
    walk(tree);
    setExpandedIds(all);
  }, [tree]);

  const collapseAll = useCallback(() => {
    setExpandedIds(new Set());
  }, []);

  // Count items with children vs orphans
  const withChildren = tree.filter(r => r._children.length > 0).length;

  return (
    <div ref={treeRoot} data-visual="panel" className="flex-1 flex flex-col min-h-0">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-border">
        <ExpandVisual name="Tree" />
        {/* Search */}
        <div className="relative flex-1 min-w-[128px] max-w-[180px]">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            ref={searchInput}
            aria-label="Search tracker items"
            placeholder="Search items..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="h-7 pl-7 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              aria-label="Clear tracker search"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {/* Status filter */}
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-muted-foreground mr-0.5">Status:</span>
          {STATUS_FILTERS.map(f => (
            <FilterBtn key={f.key} active={statusFilter === f.key} onClick={() => setStatusFilter(f.key)}>
              {f.label}
            </FilterBtn>
          ))}
        </div>

        {/* Type filter */}
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-muted-foreground mr-0.5">Type:</span>
          {TYPE_FILTERS.map(f => (
            <FilterBtn key={f.key} active={typeFilter === f.key} onClick={() => setTypeFilter(f.key)}>
              {f.label}
            </FilterBtn>
          ))}
        </div>

        {/* Count */}
        <span className="text-[10px] text-muted-foreground" data-testid="list-count"
          title="Everything this project tracks: feature folders without a roadmap record, ideas, tasks and decisions too. Roadmap records counts the records of the roadmap only.">
          {searchedItems.length}{(searchQuery || statusFilter !== 'all' || typeFilter !== 'all') ? `/${items.length}` : ''} tracked
        </span>

        <div className="flex-1" />

        {/* Expand/Collapse */}
        <button
          onClick={expandAll}
          className="text-[10px] px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent/10 transition-colors"
        >
          Expand
        </button>
        <button
          onClick={collapseAll}
          className="text-[10px] px-1.5 py-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent/10 transition-colors"
        >
          Collapse
        </button>

        {/* Create button */}
        {onCreate && (
          <button
            onClick={onCreate}
            title="Create item"
            style={{
              width: 24,
              height: 24,
              borderRadius: 4,
              border: '1px solid #334155',
              background: '#1e293b',
              color: '#94a3b8',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.15s',
            }}
            className="hover:border-blue-500 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Tree */}
      <ScrollArea className="flex-1">
        <div className="py-1">
          {tree.length === 0 ? (
            isEmptyProject ? (
              <EmptyState
                icon={Plus}
                title="No items in the tracker"
                description="Open Roadmap to see planned features, including those without tracker items."
                action={onCreateFeature ? 'Create a feature' : undefined}
                onAction={onCreateFeature}
                className="py-8"
              />
            ) : (
              <div className="flex items-center justify-center py-8 text-sm text-muted-foreground">
                No items match the current filters
              </div>
            )
          ) : (
            tree.map(item => (
              <TreeItem
                key={item.id}
                item={item}
                children={item._children}
                depth={0}
                selectedItemId={selectedItemId}
                onSelect={onSelect}
                onKeyOpen={setKeyOpened}
                onOpenDoc={onOpenDoc}
                onToggle={onToggle}
                expandedIds={expandedIds}
              />
            ))
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
