import ExpandVisual from '../ExpandVisual.jsx';
import { codeNodes, markedApproval, pendingGatesOf } from './graphOpsOverlays.js';
import { motionReduced } from '../../lib/motion.js';
import { itemTrack } from '../../lib/itemTrack.js';
import { itemFeatureCode } from '../cockpit/focusedFeature.js';
import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import cytoscape from 'cytoscape';
import cytoscapeDagre from 'cytoscape-dagre';
import cytoscapeFcose from 'cytoscape-fcose';
import { TYPE_COLORS, PHASE_LABELS, CONFIDENCE_LABELS } from './constants.js';
import { useIdeaboxStore } from './useIdeaboxStore.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { withComposeToken } from '../../lib/compose-api.js';
import { useConfirm, useConfirmWithReason } from '../ui/DialogProvider.jsx';
import { useShownGateScope, captureGateRef, refusalNow, decisionOpts } from './shared/gateDecision.js';
import { graphInitialViewport, largestGroupCentre } from './graphInitialViewport.js';
import { compactPositions, COMPACT_THRESHOLD } from './graphCompact.js';
import { separateLayout } from './graphSeparate.js';
import { settleAfterLayout } from './graphAfterLayout.js';
import { graphVersion } from '../../../lib/graph-version.js';
import SavedLayoutNote from './SavedLayoutNote.jsx';
import { sortElements, withSeededRandom } from './graphStableLayout.js';
import GroupFilter from './GroupFilter.jsx';
import { markdownToPlain } from '../../lib/markdownPlain.js';
import { itemTitle } from '../../../lib/item-record.js';
import useKeptFilter from '../../lib/useKeptFilter.js';

try { cytoscape.use(cytoscapeDagre); } catch (e) { /* already registered */ }
try { cytoscape.use(cytoscapeFcose); } catch (e) { /* already registered */ }

// ─── Constants ──────────────────────────────────────────────────────────────

const STATUS_HEX = {
  planned:     '#64748b',
  ready:       '#3b82f6',
  in_progress: '#fbbf24',
  review:      '#f59e0b',
  complete:    '#22c55e',
  blocked:     '#ef4444',
  parked:      '#6b7280',
  killed:      '#475569',
};

const TYPE_BG = Object.fromEntries(
  Object.entries(TYPE_COLORS).map(([k, hex]) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const bg = [15, 23, 42]; // #0f172a
    const mix = 0.15;
    const c = [
      Math.round(bg[0] * (1 - mix) + r * mix),
      Math.round(bg[1] * (1 - mix) + g * mix),
      Math.round(bg[2] * (1 - mix) + b * mix),
    ];
    return [k, `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`];
  })
);

const GRAPH_EXPORT = '/api/export/roadmap-graph';

const CONF_BORDER = [1, 1.5, 2, 2.5, 3];

const EDGE_CONFIG = {
  informs:     { color: '#64748b', style: 'dashed' }, // prose-derived: dashed, blocks solid (COMP-ROADMAP-GRAPH-EDGES-1)
  supports:    { color: '#22c55e', style: 'solid' },
  blocks:      { color: '#ef4444', style: 'solid' },
  contradicts: { color: '#f472b6', style: 'dashed' },
  implements:  { color: '#a78bfa', style: 'solid' },
};

const STATUS_FILTERS = [
  { key: 'all',      label: 'All',     statuses: null },
  { key: 'active',   label: 'Active',  statuses: ['planned', 'ready', 'in_progress', 'review'] },
  { key: 'complete', label: 'Done',    statuses: ['complete'] },
  { key: 'blocked',  label: 'Blocked', statuses: ['blocked', 'parked'] },
];

// ─── Helpers ────────────────────────────────────────────────────────────────

function getGroup(item) {
  return item.group || 'other';
}

// Pick the right "label" for a graph node: prefer a stable code-shaped identifier
// (featureCode, code-shaped id, leading code prefix in title) over free-form prose.
// item.title is inconsistent — sometimes a code, sometimes a description, sometimes
// a code+description joined by colon. The graph wants identifying labels.
const CODE_RE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*[a-z]?$/;
const MAX_LABEL = 24;
function shortenSlug(slug) {
  if (!slug || slug.length <= MAX_LABEL) return slug;
  // Take leading hyphen segments up to MAX_LABEL chars, append ellipsis.
  const parts = slug.split('-');
  let acc = '';
  for (const p of parts) {
    const next = acc ? acc + '-' + p : p;
    if (next.length > MAX_LABEL - 1) break;
    acc = next;
  }
  return (acc || slug.slice(0, MAX_LABEL - 1)) + '…';
}
function extractDisplayLabel(item) {
  const fc = item.lifecycle?.featureCode || item.featureCode;
  if (fc && CODE_RE.test(fc)) return fc;
  if (item.id && CODE_RE.test(item.id) && item.id.length <= 32) return item.id;
  const raw = (item.title || '').replace(/`/g, '').trim();
  // "COMP-BENCH-1: Seed repo: ~2k LOC..." → "COMP-BENCH-1"
  const prefix = raw.match(/^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*[a-z]?)\b/);
  if (prefix && prefix[1].length >= 3) return prefix[1];
  if (item.slug) return shortenSlug(item.slug);
  // Last resort: use a stable id-derived fallback rather than prose
  return item.id ? item.id.slice(0, 12) : 'item';
}

// Wrap kebab-case group IDs at hyphens so long IDs (e.g. T2-F5-COMPOSE-MIGRATE-WORKTREE)
// span multiple lines instead of overflowing into neighboring compound boxes.
function wrapGroupId(group, maxLine = 18) {
  const tokens = group.split('-');
  const lines = [];
  let current = '';
  for (const tok of tokens) {
    const next = current ? current + '-' + tok : tok;
    if (next.length > maxLine && current) {
      lines.push(current);
      current = tok;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.join('\n');
}

function buildElements(items, connections, grouped, focusActive, featureCode) {
  const elements = [];
  const itemIds = new Set(items.map(i => i.id));

  // COMP-UX-2a: Build set of item IDs belonging to the focused feature
  let focusItemIds = null;
  if (focusActive && featureCode) {
    focusItemIds = new Set(
      // COMP-UI-AUDIT-FIXES-1 (row 24): stored code only. A title prefix pulled COMP-UI-12 into COMP-UI-1.
      items.filter(i => itemFeatureCode(i) === featureCode).map(i => i.id)
    );
    // Include 1-hop neighbors (items connected to focused items)
    for (const conn of connections) {
      if (focusItemIds.has(conn.fromId) && itemIds.has(conn.toId)) focusItemIds.add(conn.toId);
      if (focusItemIds.has(conn.toId) && itemIds.has(conn.fromId)) focusItemIds.add(conn.fromId);
    }
  }

  // Compound parent nodes by feature group. Singleton
  // groups (only one member) are NOT rendered as compounds — the lone leaf
  // node sits at the top level so we don't show pointless 1-feature boxes.
  const renderedGroups = new Set();
  if (grouped) {
    const groups = new Map();
    for (const item of items) {
      const group = getGroup(item);
      if (!groups.has(group)) groups.set(group, { total: 0, active: 0, focused: false });
      const counts = groups.get(group);
      counts.total++;
      if (['in_progress', 'review', 'ready'].includes(item.status)) counts.active++;
      if (focusItemIds?.has(item.id)) counts.focused = true;
    }
    for (const [group, { active, total, focused: hasAnyFocused }] of groups) {
      if (total < 2) continue;
      renderedGroups.add(group);
      elements.push({
        data: {
          id: `group-${group}`,
          label: `${wrapGroupId(group)}\n(${active} active, ${total} total)`,
          isGroup: true,
          groupType: group,
        },
        ...(focusItemIds && !hasAnyFocused ? { classes: 'focus-dimmed' } : {}),
      });
    }
  }

  // Item nodes
  for (const item of items) {
    const slug = item.slug || item.id.slice(0, 8);
    // Use the identifying code, not free-form title prose. Wrap at hyphens
    // so long codes (e.g. T2-F5-COMPOSE-MIGRATE-WORKTREE) span multiple lines.
    const title = wrapGroupId(extractDisplayLabel(item), 14);
    const group = getGroup(item);
    const dimmed = focusItemIds && !focusItemIds.has(item.id);

    elements.push({
      data: {
        id: item.id,
        label: title,
        itemType: item.type || 'task',
        status: item.status || 'planned',
        phase: item.phase || 'vision',
        confidence: item.confidence ?? 0,
        title: item.title,
        description: item.description,
        slug,
        featureCode: item.lifecycle?.featureCode || item.featureCode || null,
        group: group || null,
        ...(grouped && group && renderedGroups.has(group) ? { parent: `group-${group}` } : {}),
      },
      ...(dimmed ? { classes: 'focus-dimmed' } : {}),
    });
  }

  // Edges
  for (const conn of connections) {
    if (!itemIds.has(conn.fromId) || !itemIds.has(conn.toId)) continue;
    let source, target;
    if (conn.type === 'supports' || conn.type === 'blocks') {
      source = conn.toId; target = conn.fromId;
    } else {
      source = conn.fromId; target = conn.toId;
    }
    const cfg = EDGE_CONFIG[conn.type] || EDGE_CONFIG.informs;
    elements.push({
      data: {
        id: conn.id || `${conn.fromId}-${conn.toId}`,
        source, target,
        edgeType: conn.type,
        edgeColor: cfg.color,
        edgeStyle: cfg.style,
      },
    });
  }

  return elements;
}

function buildStylesheet() {
  return [
    // Group compound nodes
    {
      selector: '[?isGroup]',
      style: {
        'label': 'data(label)', 'text-valign': 'top', 'text-halign': 'center',
        'font-size': '10px', 'font-weight': 600, 'color': '#64748b',
        'text-transform': 'uppercase', 'letter-spacing': '0.08em',
        'text-wrap': 'wrap', 'text-max-width': '160px',
        'background-color': '#1a2537',
        'border-width': 1, 'border-color': '#283548', 'border-style': 'solid',
        'padding': '24px', 'text-margin-y': -4,
      },
    },
    // Item nodes
    {
      selector: 'node[status]',
      style: {
        'label': 'data(label)', 'text-valign': 'center', 'text-halign': 'center',
        'font-size': '9px', 'font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", monospace',
        'font-weight': 500, 'color': '#e2e8f0',
        'text-wrap': 'wrap', 'text-max-width': '130px',
        'width': '150px', 'height': '60px', 'shape': 'round-rectangle',
        'background-color': '#1e293b',
        'border-style': 'solid', 'border-width': 2, 'border-color': '#3b82f6',
      },
    },
    ...Object.entries(STATUS_HEX).map(([status, color]) => ({
      selector: `node[status="${status}"]`,
      style: {
        'border-color': color,
        ...(status === 'parked' || status === 'killed' ? { opacity: 0.7 } : {}),
      },
    })),
    ...Object.entries(TYPE_BG).map(([type, bg]) => ({
      selector: `node[itemType="${type}"]`, style: { 'background-color': bg },
    })),
    ...CONF_BORDER.map((w, i) => ({
      selector: `node[confidence=${i}]`, style: { 'border-width': w },
    })),
    {
      selector: 'node:selected',
      style: { 'background-color': '#1e3a5f', 'border-width': 3, 'border-color': '#60a5fa' },
    },
    {
      selector: 'edge',
      style: {
        'width': 1.5, 'line-color': 'data(edgeColor)',
        'target-arrow-color': 'data(edgeColor)', 'target-arrow-shape': 'triangle',
        'arrow-scale': 0.8, 'curve-style': 'bezier', 'opacity': 0.6,
      },
    },
    { selector: 'edge[edgeStyle="dashed"]', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 3], 'target-arrow-shape': 'diamond' } },
    { selector: 'edge[edgeType="blocks"]', style: { 'target-arrow-shape': 'tee' } },
    { selector: 'edge[edgeType="informs"]', style: { 'target-arrow-shape': 'triangle' } },
    { selector: '.dimmed', style: { opacity: 0.35 } },
    { selector: '.focus-dimmed', style: { opacity: 0.15, 'events': 'no' } },
    { selector: '.highlighted', style: { 'border-width': 3, 'border-color': '#60a5fa' } },
    // COMP-UX-1c: Build state overlay styles
    { selector: '.build-building', style: { 'border-color': '#3b82f6', 'border-width': 3, 'shadow-color': '#3b82f6', 'shadow-opacity': 0.6, 'shadow-blur': 12 } },
    { selector: '.build-gate-pending', style: { 'border-color': '#f59e0b', 'border-width': 3, 'shadow-color': '#f59e0b', 'shadow-opacity': 0.5, 'shadow-blur': 8 } },
    { selector: '.build-blocked-downstream', style: { 'opacity': 0.35, 'border-color': '#94a3b8' } },
    { selector: '.build-error', style: { 'border-color': '#ef4444', 'border-width': 3, 'shadow-color': '#ef4444', 'shadow-opacity': 0.5, 'shadow-blur': 8 } },
    // COMP-VIS-1: Agent topology overlay styles
    { selector: '[?isAgentGroup]', style: {
      'label': 'data(label)', 'text-valign': 'top', 'text-halign': 'center',
      'font-size': '9px', 'color': '#64748b', 'text-transform': 'uppercase',
      'background-color': '#0f1a2b', 'border-width': 1, 'border-color': '#1e3050',
      'border-style': 'dashed', 'padding': '14px',
    }},
    { selector: '[?isAgentNode]', style: {
      'label': 'data(label)', 'text-valign': 'center', 'text-halign': 'center',
      'font-size': '8px', 'font-family': 'monospace', 'color': '#e2e8f0',
      'text-wrap': 'wrap', 'text-max-width': '70px',
      'width': '80px', 'height': '40px', 'shape': 'diamond',
      'background-color': '#1e293b',
      'border-style': 'solid', 'border-width': 2, 'border-color': 'data(agentColor)',
    }},
    { selector: '[agentStatus="complete"]', style: { 'border-style': 'dashed', 'opacity': 0.6 }},
    { selector: '[agentStatus="failed"]', style: { 'border-color': '#ef4444', 'border-style': 'dashed', 'opacity': 0.6 }},
    { selector: '[?isRelayEdge]', style: {
      'width': 1, 'line-color': '#475569', 'line-style': 'dashed',
      'line-dash-pattern': [8, 4],
      'target-arrow-color': '#475569', 'target-arrow-shape': 'triangle',
      'arrow-scale': 0.6, 'curve-style': 'bezier', 'opacity': 0.4,
    }},
    { selector: '.relay-active', style: { 'width': 2, 'line-color': '#3b82f6', 'opacity': 0.8, 'target-arrow-color': '#3b82f6' }},
    { selector: '.relay-result', style: { 'width': 2, 'line-color': '#10b981', 'opacity': 0.8, 'target-arrow-color': '#10b981' }},
    // Item 188: Idea node style (dashed circle)
    { selector: '.idea-node', style: {
      'label': 'data(label)', 'text-valign': 'center', 'text-halign': 'center',
      'font-size': '8px', 'font-family': 'monospace', 'color': '#fbbf24',
      'text-wrap': 'wrap', 'text-max-width': '70px',
      'width': '70px', 'height': '70px', 'shape': 'ellipse',
      'background-color': '#451a0310',
      'border-style': 'dashed', 'border-width': 1.5, 'border-color': '#f59e0b',
      'opacity': 0.85,
    }},
    { selector: 'edge[edgeType="idea"]', style: {
      'width': 1, 'line-color': '#f59e0b', 'line-style': 'dashed',
      'line-dash-pattern': [6, 3],
      'target-arrow-color': '#f59e0b', 'target-arrow-shape': 'triangle',
      'arrow-scale': 0.7, 'curve-style': 'bezier', 'opacity': 0.5,
    }},
  ];
}

// ─── Tooltip ─────────────────────────────────────────────────────────────────

function Tooltip({ data }) {
  if (!data) return null;
  const { x, y, item } = data;
  const statusColor = STATUS_HEX[item.status] || STATUS_HEX.planned;
  const typeColor = TYPE_COLORS[item.itemType] || '#94a3b8';
  const left = x + 300 > window.innerWidth ? x - 294 : x + 14;
  const top = Math.min(y - 10, window.innerHeight - 200);
  // COMP-PROJECT-GRAPH-DOC-PANEL-1 r2: descriptions are markdown; the card shows them as plain text, never raw `##` or links.
  const desc = markdownToPlain(item.description);

  return (
    <div style={{
      position: 'fixed', left, top, zIndex: 9999, pointerEvents: 'none', maxWidth: 280,
      background: '#1e293b', border: '1px solid #475569',
      borderRadius: 8, padding: '10px 13px', fontSize: 12,
      boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
    }}>
      <div style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc', marginBottom: 3 }}>{item.slug}</div>
      <div style={{ color: '#94a3b8', marginBottom: 6, lineHeight: 1.4 }}>{itemTitle(item)}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <Badge color={statusColor}>{(item.status || 'planned').replace('_', ' ')}</Badge>
        <Badge color={typeColor}>{item.itemType}</Badge>
        {item.phase && <Badge color="#94a3b8">{PHASE_LABELS[item.phase] || item.phase}</Badge>}
      </div>
      {desc && (
        <div style={{ marginTop: 8, color: '#94a3b8', fontSize: 11, lineHeight: 1.4 }} data-testid="graph-tooltip-desc">
          {desc.length > 140 ? desc.slice(0, 140) + '\u2026' : desc}
        </div>
      )}
      <div style={{ marginTop: 6, color: '#64748b', fontSize: 10 }}>
        {CONFIDENCE_LABELS[item.confidence || 0]} confidence
      </div>
    </div>
  );
}

// Right-click "Change group..." popover. Inline so the surrounding
// component can wire onApply / onClose. We avoid native prompt/confirm
// because they break browser automation.
function GroupChangePopover({ data, onApply, onClose }) {
  const { x, y, currentGroup } = data;
  const [value, setValue] = useState(currentGroup || '');
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  // Dismiss on Escape (window-level so it works even if input not focused).
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Click outside dismisses. We attach to window with a microtask delay so
  // the click that opened the popover doesn't immediately close it.
  useEffect(() => {
    const handler = (e) => {
      const root = document.getElementById('group-change-popover-root');
      if (root && !root.contains(e.target)) onClose();
    };
    const t = setTimeout(() => window.addEventListener('mousedown', handler), 0);
    return () => { clearTimeout(t); window.removeEventListener('mousedown', handler); };
  }, [onClose]);

  const left = x + 240 > window.innerWidth ? x - 234 : x + 14;
  const top = Math.min(y - 10, window.innerHeight - 120);

  const submit = () => onApply(value.trim());

  return (
    <div
      id="group-change-popover-root"
      data-testid="group-change-popover"
      style={{
        position: 'fixed', left, top, zIndex: 10000, width: 220,
        background: '#1e293b', border: '1px solid #475569',
        borderRadius: 8, padding: '10px 12px', boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
      }}
    >
      <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Change group
      </div>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); submit(); }
        }}
        placeholder="(no group)"
        style={{
          width: '100%', boxSizing: 'border-box', fontSize: 12, padding: '5px 7px',
          background: '#0f172a', color: '#f8fafc', border: '1px solid #334155',
          borderRadius: 4, outline: 'none',
        }}
      />
      <div style={{ display: 'flex', gap: 6, marginTop: 8, justifyContent: 'flex-end' }}>
        <button
          onClick={onClose}
          style={{
            fontSize: 11, padding: '3px 9px', borderRadius: 4, cursor: 'pointer',
            background: 'transparent', color: '#94a3b8', border: '1px solid #334155',
          }}
        >Cancel</button>
        <button
          onClick={submit}
          data-testid="group-change-apply"
          style={{
            fontSize: 11, padding: '3px 9px', borderRadius: 4, cursor: 'pointer',
            background: '#2563eb', color: '#f8fafc', border: '1px solid #2563eb',
          }}
        >Apply</button>
      </div>
    </div>
  );
}

function Badge({ color, children }) {
  return (
    <span style={{
      fontSize: 10, padding: '1px 6px', borderRadius: 3, fontWeight: 600,
      background: `${color}20`, color, border: `1px solid ${color}40`,
      textTransform: 'uppercase', letterSpacing: '0.03em',
    }}>{children}</span>
  );
}

// ─── Toolbar buttons ─────────────────────────────────────────────────────────

const btnBase = {
  fontSize: 11, padding: '3px 9px', borderRadius: 4, cursor: 'pointer',
  transition: 'all 0.15s',
};

function FilterBtn({ active, onClick, children, title }) {
  return (
    <button onClick={onClick} title={title} aria-pressed={active} style={{
      ...btnBase,
      border: `1px solid ${active ? '#3b82f6' : '#334155'}`,
      background: active ? '#3b82f6' : '#1e293b',
      color: active ? '#fff' : '#94a3b8',
    }}>{children}</button>
  );
}

function CtrlBtn({ onClick, children, title }) {
  return (
    <button onClick={onClick} title={title} style={{
      ...btnBase, border: '1px solid #334155', background: '#1e293b', color: '#94a3b8',
    }}>{children}</button>
  );
}

/**
 * COMP-COCKPIT-FLEET-PROJECTS-2: the feature-prefix group filter, moved here from the left bar (which lists PROJECTS
 * in every room). The button is lit while any group is hidden; the list is the left bar's GroupFilter, unchanged.
 */
function GroupsPopover({ items, hiddenGroups, onToggleGroup }) {
  const [open, setOpen] = useState(false);
  const hidden = hiddenGroups?.size ?? 0;
  return (
    <div className="relative">
      <FilterBtn active={open || hidden > 0} onClick={() => setOpen((v) => !v)}>
        <span data-testid="graph-groups-toggle" aria-expanded={open}>Groups{hidden > 0 ? ` (${hidden} hidden)` : ''}</span>
      </FilterBtn>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 199 }} onClick={() => setOpen(false)} />
          <div data-testid="graph-groups-popover"
            className="absolute right-0 top-full mt-1 w-56 max-h-80 overflow-auto rounded-md border bg-popover text-popover-foreground p-1 shadow-lg"
            style={{ zIndex: 200 }}>
            <GroupFilter items={items ?? []} hiddenGroups={hiddenGroups} onToggleGroup={onToggleGroup} />
            <p className="px-2 py-1 text-[10px]" style={{ color: 'hsl(var(--muted-foreground))' }}>Click a group to hide or show it in the graph.</p>
          </div>
        </>
      )}
    </div>
  );
}

function Sep() {
  return <div style={{ width: 1, height: 20, background: '#334155', margin: '0 2px' }} />;
}

// ─── COMP-UX-1c: Build badges & gate popover ────────────────────────────────

const BUILD_STATE_CLASSES = ['build-building', 'build-gate-pending', 'build-blocked-downstream', 'build-error'];

const BADGE_CONFIG = {
  building:     { bg: '#3b82f620', border: '#3b82f6', color: '#3b82f6', label: '\u2699' },
  gate_pending: { bg: '#f59e0b20', border: '#f59e0b', color: '#f59e0b', label: '\u26A0' },
  error:        { bg: '#ef444420', border: '#ef4444', color: '#ef4444', label: '\u2716' },
};

function BuildBadge({ badge, onClick }) {
  const cfg = BADGE_CONFIG[badge.state];
  if (!cfg) return null;
  return (
    <div
      onClick={onClick}
      style={{
        position: 'absolute', left: badge.x, top: badge.y,
        width: 16, height: 16, borderRadius: '50%',
        background: cfg.bg, border: `1.5px solid ${cfg.border}`,
        color: cfg.color, fontSize: 9, fontWeight: 700,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: onClick ? 'pointer' : 'default', zIndex: 100,
        pointerEvents: onClick ? 'auto' : 'none',
      }}
      title={badge.state.replace(/_/g, ' ')}
    >{cfg.label}</div>
  );
}

// Fix r3 (delta 2 H1): `onResolve(gateId, outcome, comment, ref)` gets the scoped reference captured when the decision
// was opened (gateDecision.js), so a Kill confirmed after a project switch names A, and the store refuses it.
export function GatePopover({ featureCode, gates, items, badgePositions, onResolve, onClose }) {
  const confirmWithReason = useConfirmWithReason();
  const shown = useShownGateScope();
  const badge = badgePositions.find(b => b.featureCode === featureCode);
  // The approval this popover was opened for. Its actions never move on to another one.
  const [opened] = useState(() => markedApproval(featureCode, badge?.nodeId, items, gates));
  if (!badge || (!opened.gate && !opened.why)) return null;
  const marked = items.find(i => i.id === badge.nodeId);
  const gate = opened.gate && marked && pendingGatesOf(marked, items, gates).find(g => g.id === opened.gate.id);
  const why = gate ? null : opened.why ?? 'The approval this opened with is no longer waiting.';
  const gateLabel = gate?.stepId
    ? gate.stepId.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
    : 'Gate';

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 199 }} onClick={onClose} />
      <div style={{
        position: 'absolute', left: badge.x - 80, top: badge.y + 22, zIndex: 200,
        width: 200, background: '#1e293b', border: '1px solid #475569',
        borderRadius: 8, padding: '10px 12px', boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
      }}>
        <div style={{ fontSize: 10, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{gateLabel}</div>
        <div style={{ fontSize: 12, color: '#f8fafc', fontWeight: 600, marginBottom: 8 }}>{featureCode}</div>
        {why ? <div role="status" style={{ fontSize: 11, color: '#cbd5e1', lineHeight: 1.4 }}>{why}</div> : (
          <div style={{ display: 'flex', gap: 4 }}>
            <button onClick={() => onResolve(gate.id, 'approve', undefined, captureGateRef(shown, gate.id))} style={{ flex: 1, padding: '4px 0', fontSize: 10, fontWeight: 600, borderRadius: 4, background: '#22c55e20', color: '#22c55e', border: '1px solid #22c55e40', cursor: 'pointer' }}>Approve</button>
            <button onClick={async () => {
              const ref = captureGateRef(shown, gate.id); // captured at open, not at confirm
              const reason = await confirmWithReason({ title: 'Send this work back?', label: 'What should change? (required)', check: () => refusalNow(ref) });
              if (reason) onResolve(gate.id, 'revise', reason, ref);
            }} style={{ flex: 1, padding: '4px 0', fontSize: 10, fontWeight: 600, borderRadius: 4, background: '#f59e0b20', color: '#f59e0b', border: '1px solid #f59e0b40', cursor: 'pointer' }}>Revise</button>
            <button onClick={async () => {
              const ref = captureGateRef(shown, gate.id); // captured at open, not at confirm
              const reason = await confirmWithReason({ title: 'Kill this gate?', label: 'Reason (required)', destructive: true, check: () => refusalNow(ref) });
              if (reason) onResolve(gate.id, 'kill', reason, ref);
            }} style={{ flex: 1, padding: '4px 0', fontSize: 10, fontWeight: 600, borderRadius: 4, background: '#ef444420', color: '#ef4444', border: '1px solid #ef444440', cursor: 'pointer' }}>Kill</button>
          </div>
        )}
      </div>
    </>
  );
}

// ─── Main component ─────────────────────────────────────────────────────────

export default function GraphView({ items, connections, selectedItemId, onSelect, onUpdate, onOpenDoc, onCreateFeature, isEmptyProject, visibleTracks, hiddenGroups, onToggleGroup, buildStateMap, resolveGate, gates, spawnedAgents, agentRelays, agentOverlay, featureCode, focusActive, readOnly = false, exportFrom = GRAPH_EXPORT, exportNote = null, wholeMap = null }) {
  // `wholeMap`: the workspace's `{items, connections}` when `items` is only a part of them; card positions name its version.
  // COMP-COCKPIT-PROJECT-MODEL-1: `readOnly` (a project's merged graph) loads and saves no layout, offers no group change
  // and no Save HTML: every one of those is a workspace-bound write (wsFetch carries the bound workspace's header).
  const confirm = useConfirm();
  const containerRef = useRef(null);
  const cyRef = useRef(null);
  // Persistent layout: saved positions keyed by item id (leaf nodes only —
  // group compounds are derived from their children). Hydrated once from
  // GET /api/graph/layout, then mutated in-place as nodes get placed/dragged.
  const savedPositionsRef = useRef({});
  const savedPositionsLoadedRef = useRef(false);
  // Pending changes batched into a single POST (debounced).
  const pendingPositionsRef = useRef({});
  const saveTimerRef = useRef(null);
  // The map on screen, and the one the saved positions were made for (B-GL1). `arranged`: a card was moved by hand.
  const mapVersion = useMemo(() => (readOnly ? null : graphVersion(wholeMap ?? { items, connections })), [readOnly, wholeMap, items, connections]);
  const mapVersionRef = useRef(mapVersion);
  mapVersionRef.current = mapVersion;
  const pendingArrangedRef = useRef(false);
  // F-06: where a card was before the move that is being saved, so a refused move can go back.
  const pendingBeforeRef = useRef({});
  const grabbedRef = useRef({});
  const savingRef = useRef(Promise.resolve());
  const projectRef = useRef(undefined);
  const [savedLayout, setSavedLayout] = useState(null);
  const [usesSaved, setUsesSaved] = useState(false);
  const [tooltip, setTooltip] = useState(null);
  const [statusFilter, setStatusFilter] = useKeptFilter(['graph', readOnly ? 'project' : 'workspace', 'status'], 'active');
  const [grouped, setGrouped] = useState(true);
  const [compactChoice, setCompactChoice] = useState(null);
  const [showLegend, setShowLegend] = useState(false);
  const [gatePopover, setGatePopover] = useState(null); // {code, nodeId} of the clicked mark
  // Right-click "Change group..." popover state. `null` = closed.
  // When open: { x, y, itemId, currentGroup }
  const [groupPopover, setGroupPopover] = useState(null);
  const [badgePositions, setBadgePositions] = useState([]);
  const [showAgentTopology, setShowAgentTopology] = useState(false);
  const [showIdeas, setShowIdeas] = useState(false);

  // Ideabox store — ideas with mapsTo references (for Item 188)
  const ideaboxIdeas = useIdeaboxStore(s => s.ideas);

  // ─── Layout persistence ────────────────────────────────────────────────
  // Hydrate without delaying first paint. The current instance owns the mode,
  // even if the user changes filters before the saved positions arrive.
  useEffect(() => {
    if (readOnly) { savedPositionsLoadedRef.current = true; return undefined; }
    let cancelled = false;
    wsFetch('/api/graph/layout')
      .then(r => r.ok ? r.json() : { positions: {} })
      .then(body => {
        if (cancelled) return;
        savedPositionsRef.current = { ...body.positions, ...savedPositionsRef.current };
        savedPositionsLoadedRef.current = true;
        if (body.project) {
          projectRef.current = body.project;
          setSavedLayout({ project: body.project, madeFor: body.madeFor ?? null });
        }
        // If the graph already mounted before hydration completed, retro-apply.
        const cy = cyRef.current;
        if (cy && applySavedAndCapture(cy)) separateLayout(cy);
      })
      .catch(() => { savedPositionsLoadedRef.current = true; });
    return () => { cancelled = true; };
  }, [readOnly]);

  // F-06: places that were not saved go back. A card moved again since keeps its newer place, which is still to be saved.
  const undoSave = useCallback((positions, before) => {
    const cy = cyRef.current;
    const prefix = cy?.scratch('_positionPrefix') ?? '';
    for (const [key, was] of Object.entries(before)) {
      if (key in pendingPositionsRef.current) { pendingBeforeRef.current[key] = was; continue; }
      if (savedPositionsRef.current[key] !== positions[key]) continue;
      if (was.saved) savedPositionsRef.current[key] = was.saved;
      else delete savedPositionsRef.current[key];
      const place = was.place ?? was.saved;
      if (cy && place && key.startsWith(prefix)) cy.$id(key.slice(prefix.length)).position({ ...place });
    }
  }, []);

  // One save at a time, so a refusal always knows the place before it. The version is that of the map at this moment.
  const savePending = useCallback(async () => {
    const positions = pendingPositionsRef.current, before = pendingBeforeRef.current, arranged = pendingArrangedRef.current;
    pendingPositionsRef.current = {};
    pendingBeforeRef.current = {};
    pendingArrangedRef.current = false;
    if (!Object.keys(positions).length) return;
    let body = null;
    try {
      const r = await wsFetch('/api/graph/layout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ positions, project: projectRef.current, version: mapVersionRef.current, arranged }),
      });
      body = await r.json();
      if (!r.ok) throw new Error(body.error);
      if (projectRef.current) setSavedLayout({ project: projectRef.current, madeFor: body.madeFor ?? null });
    } catch (err) {
      console.warn('[graph-layout] save failed:', err);
      undoSave(positions, before);
      if (!arranged) return; // places the page filled in by itself: nothing the person did
      const why = body?.code ? body.error : 'The server did not save it. Try again in a moment.';
      notify(`The move was not saved, so the card is back where it was. ${why}`, 'error');
    }
  }, [undoSave]);

  // Schedule a debounced POST for any pending position changes.
  const flushSave = useCallback(() => {
    saveTimerRef.current = null;
    savingRef.current = savingRef.current.then(savePending);
  }, [savePending]);

  const queueSave = useCallback((updates, { arranged = false } = {}) => {
    if (readOnly) return;
    if (arranged) pendingArrangedRef.current = true;
    for (const key of Object.keys(updates)) {
      pendingBeforeRef.current[key] ??= { saved: savedPositionsRef.current[key], place: grabbedRef.current[key] };
    }
    Object.assign(pendingPositionsRef.current, updates);
    Object.assign(savedPositionsRef.current, updates);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushSave, 500);
  }, [flushSave, readOnly]);

  // Compact positions are reproducible. Only explicit drags are persisted,
  // in a separate key space so the original workspace layout stays available.
  // Group compounds are skipped — their position derives from children.
  const applySavedAndCapture = useCallback((cy) => {
    const saved = savedPositionsRef.current;
    const newlyCaptured = {};
    const prefix = cy.scratch('_positionPrefix');
    let moved = false;
    cy.batch(() => cy.nodes('node[status]').forEach(node => {
      // Skip overlay nodes that aren't real items (agents, ideas).
      const data = node.data();
      if (data.isAgentNode || data.isIdeaNode) return;
      const id = prefix + node.id();
      const sp = saved[id];
      if (sp && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
        node.position({ x: sp.x, y: sp.y });
        moved = true;
      } else if (!prefix && !cy.scratch('_packed')) {
        const p = node.position();
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
          newlyCaptured[id] = { x: p.x, y: p.y };
        }
      }
    }));
    if (Object.keys(newlyCaptured).length) queueSave(newlyCaptured);
    setUsesSaved(moved);
    return moved;
  }, [queueSave]);

  // COMP-VIS-1: Auto-enable on first running agent, auto-disable when all finish
  const prevHadRunning = useRef(false);
  useEffect(() => {
    const hasRunning = spawnedAgents?.some(a => a.status === 'running');
    if (hasRunning && !prevHadRunning.current) {
      setShowAgentTopology(true);
    } else if (!hasRunning && prevHadRunning.current && spawnedAgents?.length > 0) {
      setShowAgentTopology(false);
    }
    prevHadRunning.current = !!hasRunning;
  }, [spawnedAgents]);

  // All non-doc items with their groups
  const nonDocItems = useMemo(() =>
    items.filter(i => {
      const t = i.title || '';
      return !t.startsWith('`docs/') && !t.startsWith('docs/');
    }),
    [items],
  );

  // Filter by status, visible tracks, and group
  const filteredItems = useMemo(() => {
    let result = nonDocItems;
    const preset = STATUS_FILTERS.find(f => f.key === statusFilter);
    if (preset?.statuses) {
      result = result.filter(i => preset.statuses.includes(i.status || 'planned'));
    }
    if (visibleTracks) {
      const getTrack = (item) => itemTrack(item) || item.type || 'other';
      result = result.filter(i => visibleTracks.has(getTrack(i)));
    }
    if (hiddenGroups?.size > 0) {
      result = result.filter(i => !hiddenGroups.has(getGroup(i)));
    }
    return result;
  }, [nonDocItems, statusFilter, visibleTracks, hiddenGroups]);

  const filteredConnections = useMemo(() => {
    const ids = new Set(filteredItems.map(i => i.id));
    return connections.filter(c => ids.has(c.fromId) && ids.has(c.toId));
  }, [connections, filteredItems]);

  // COMP-VIS-1: Stable agent elements — depends on spawnedAgents (structural changes + status)
  // Does NOT depend on agentRelays/activeEdgeIds (those are handled via CSS classes, not element rebuild)
  const agentElements = useMemo(() => {
    if (!agentOverlay || !agentOverlay.nodes.length) return [];
    return [...agentOverlay.nodes, ...agentOverlay.edges];
  }, [spawnedAgents]);

  // Build idea overlay elements (dashed circles connected to mapsTo features)
  const ideaElements = useMemo(() => {
    if (!showIdeas) return [];
    const itemIds = new Set(filteredItems.map(i => i.id));
    const result = [];
    for (const idea of ideaboxIdeas) {
      if (!idea.mapsTo) continue;
      const nodeId = `idea-${idea.id}`;
      result.push({
        data: {
          id: nodeId,
          label: `${idea.id}\n${idea.title.slice(0, 20)}${idea.title.length > 20 ? '…' : ''}`,
          isIdeaNode: true,
          status: 'idea',  // satisfies node[status] selector for handlers
          ideaId: idea.id,
        },
        classes: 'idea-node',
      });
      // Connect to mapsTo references (may be comma-separated)
      const refs = idea.mapsTo.split(',').map(r => r.trim()).filter(Boolean);
      for (const ref of refs) {
        // Find the item that carries this code (stored code only, row 24)
        const target = filteredItems.find(i => itemFeatureCode(i) === ref);
        if (target) {
          result.push({
            data: {
              id: `idea-edge-${idea.id}-${target.id}`,
              source: nodeId,
              target: target.id,
              edgeType: 'idea',
              edgeColor: '#f59e0b',
              edgeStyle: 'dashed',
            },
          });
        }
      }
    }
    return result;
  }, [showIdeas, ideaboxIdeas, filteredItems]);

  const elements = useMemo(() => {
    const base = buildElements(filteredItems, filteredConnections, grouped, focusActive, featureCode);
    let result = base;
    if (showAgentTopology && agentElements.length > 0) {
      result = [...result, ...agentElements];
    }
    if (showIdeas && ideaElements.length > 0) {
      result = [...result, ...ideaElements];
    }
    return result;
  }, [filteredItems, filteredConnections, grouped, showAgentTopology, agentElements, showIdeas, ideaElements, focusActive, featureCode]);

  const large = nonDocItems.length >= COMPACT_THRESHOLD;
  const compact = compactChoice ?? large;
  const positionPrefix = compact ? (grouped ? 'compact:groups:' : 'compact:flat:') : '';
  const stylesheet = useMemo(() => buildStylesheet(), []);

  // ─── Cytoscape lifecycle ────────────────────────────────────────────────

  useEffect(() => {
    if (!containerRef.current) return;

    if (cyRef.current) { cyRef.current.destroy(); cyRef.current = null; }

    // Large graphs never run a synchronous force simulation, even when
    // restoring the original layout. The preset fills in any missing cards.
    const packed = compact || filteredItems.length >= COMPACT_THRESHOLD;
    const cy = withSeededRandom(() => cytoscape({
      container: containerRef.current,
      elements: sortElements(elements),
      style: stylesheet,
      layout: packed ? { name: 'preset', fit: false, positions: compactPositions(elements) } : {
        name: 'fcose',
        quality: 'proof',
        animate: false,
        fit: false,
        padding: 20,
        nodeSeparation: 80,
        // COMP-WIKI-GRAPH-SURFACES-1: an edge longer than a card (150 px wide), so two linked cards are not pulled onto
        // each other. On the merged SmartMemory graph (120 / 6000) 346 card pairs overlapped before separateLayout and
        // the pass took 627 ms with 17 boxes sent to the edge; at 200 / 20000: 198 pairs, 239 ms, 1 box.
        idealEdgeLength: 200,
        nodeRepulsion: 20000,
        gravity: 0.3,
        gravityRange: 1.5,
        tilingPaddingVertical: 12,
        tilingPaddingHorizontal: 12,
      },
      minZoom: 0.001, maxZoom: 4, wheelSensitivity: 0.3, boxSelectionEnabled: false,
    }));
    cy.scratch('_positionPrefix', positionPrefix);
    cy.scratch('_packed', packed);
    cyRef.current = cy;

    // The view this page chose itself, as long as nobody zoomed or moved it.
    const viewNow = () => JSON.stringify([cy.zoom(), cy.pan()]);
    let ownView;
    // A packed grid is already separated unless the owner moved cards.
    settleAfterLayout(cy, {
      savedLoaded: savedPositionsLoadedRef.current,
      applySavedAndCapture,
      separateLayout: (graph, moved) => { if (!packed || moved) separateLayout(graph); },
      applyReadableViewport,
    });
    ownView = viewNow();

    // Another size of the window or its panels: the first view again, or, once a person chose a view or an item, the
    // same point in the middle. Without it a drawing made for 1440 px lies outside a window of 390 px.
    const container = containerRef.current;
    let [width, height] = [cy.width(), cy.height()];
    const sized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      if (cy.destroyed() || !container.clientWidth || !container.clientHeight) return;
      const own = viewNow() === ownView && !selectedRef.current;
      cy.resize();
      const [dx, dy] = [cy.width() - width, cy.height() - height];
      if (!dx && !dy) return;
      [width, height] = [cy.width(), cy.height()];
      if (own) {
        cy.fit(undefined, 30);
        applyReadableViewport(cy);
        ownView = viewNow();
      } else if (cy.animated()) {
        // Still on the way to the picked item: that way ends in the middle of the old window.
        cy.stop(true);
        cy.center(cy.$id(selectedRef.current));
      } else cy.panBy({ x: dx / 2, y: dy / 2 });
    }) : null;
    sized?.observe(container);

    cy.on('grab', 'node[status]', (evt) => {
      const p = evt.target.position();
      grabbedRef.current[positionPrefix + evt.target.id()] = { x: p.x, y: p.y };
    });
    // Persist user-dragged positions (leaf nodes only).
    cy.on('dragfree', 'node[status]', (evt) => {
      const node = evt.target;
      const data = node.data();
      if (data.isAgentNode || data.isIdeaNode) return;
      const p = node.position();
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
      queueSave({ [positionPrefix + node.id()]: { x: p.x, y: p.y } }, { arranged: true });
    });

    // Highlight initially selected item (no pan)
    if (selectedItemId) {
      const node = cy.$id(selectedItemId);
      if (node.length) highlightChain(cy, node);
    }

    cy.on('mouseover', 'node[status]', (evt) => {
      const pos = evt.renderedPosition || evt.position;
      const rect = cy.container().getBoundingClientRect();
      setTooltip({ x: rect.left + pos.x, y: rect.top + pos.y, item: evt.target.data() });
    });
    cy.on('mousemove', 'node[status]', (evt) => {
      const pos = evt.renderedPosition || evt.position;
      const rect = cy.container().getBoundingClientRect();
      setTooltip(prev => prev ? { x: rect.left + pos.x, y: rect.top + pos.y, item: prev.item } : null);
    });
    cy.on('mouseout', 'node[status]', () => setTooltip(null));

    cy.on('tap', 'node[status]', (evt) => {
      clickedInGraphRef.current = true;
      highlightChain(cy, evt.target);
      onSelect(evt.target.id());
    });
    // COMP-ROADMAP-DOC-LINKS-1: a double tap on an item opens its design doc (the two taps before it only selected). Agent, idea
    // and group nodes are not roadmap items. The ref keeps the handler current: this effect only re-binds on elements/stylesheet.
    cy.on('dbltap', 'node[status]', (evt) => {
      const data = evt.target.data();
      if (data.isAgentNode || data.isIdeaNode || data.isGroup) return;
      onOpenDocRef.current?.(evt.target.id());
    });
    cy.on('tap', (evt) => {
      if (evt.target === cy) {
        cy.elements().removeClass('dimmed highlighted');
      }
    });

    // Right-click leaf node → open "Change group..." popover.
    // Skip overlay nodes (agents, ideas) and group compounds.
    cy.on('cxttap', 'node[status]', (evt) => {
      const data = evt.target.data();
      if (data.isAgentNode || data.isIdeaNode || data.isGroup) return;
      if (readOnlyRef.current) return;
      // Suppress browser context menu (cytoscape doesn't auto-suppress).
      try { evt.originalEvent?.preventDefault(); } catch { /* noop */ }
      const pos = evt.renderedPosition || evt.position;
      const rect = cy.container().getBoundingClientRect();
      setGroupPopover({
        x: rect.left + pos.x,
        y: rect.top + pos.y,
        itemId: evt.target.id(),
        currentGroup: data.group || '',
      });
      setTooltip(null);
    });
    // Also block the native browser context menu inside the graph container.
    cy.container().addEventListener('contextmenu', (e) => e.preventDefault());

    return () => {
      sized?.disconnect();
      // Flush any pending position saves before tearing down.
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        flushSave();
      }
      cy.destroy();
      cyRef.current = null;
    };
  }, [elements, stylesheet, positionPrefix, compact]); // eslint-disable-line react-hooks/exhaustive-deps

  // COMP-UX-1e: Highlight selected item; only pan if selection came from outside the graph
  const clickedInGraphRef = useRef(false);
  const onOpenDocRef = useRef(onOpenDoc);
  onOpenDocRef.current = onOpenDoc;
  const selectedRef = useRef(selectedItemId);
  selectedRef.current = selectedItemId;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !selectedItemId) return;
    const node = cy.$id(selectedItemId);
    if (node.length) {
      cy.elements().removeClass('dimmed highlighted');
      highlightChain(cy, node);
      // Only pan when navigated from outside (View in Graph, ops strip click, etc.)
      if (!clickedInGraphRef.current) {
        cy.animate({ center: { eles: node }, duration: motionReduced() ? 0 : 200 });
      }
      clickedInGraphRef.current = false;
    }
  }, [selectedItemId]);

  // COMP-UX-1c: Apply build-state classes to nodes
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.nodes().removeClass(BUILD_STATE_CLASSES.join(' '));
    if (!buildStateMap || Object.keys(buildStateMap).length === 0) return;
    for (const [featureCode, state] of Object.entries(buildStateMap)) {
      const className = `build-${state.replace(/_/g, '-')}`;
      const node = codeNodes(cy, featureCode); // the recorded code first, as on the mark and its button
      if (node.length) node.addClass(className);
    }
  }, [buildStateMap]);

  // COMP-UX-1c: Pulse animation for building nodes
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !buildStateMap) return;
    const hasBuilding = Object.values(buildStateMap).includes('building');
    if (!hasBuilding) return;
    let bright = true;
    const interval = setInterval(() => {
      const nodes = cy.nodes('.build-building');
      if (!nodes.length) return;
      bright = !bright;
      nodes.style('shadow-blur', bright ? 12 : 4);
      nodes.style('shadow-opacity', bright ? 0.6 : 0.2);
    }, 800);
    return () => clearInterval(interval);
  }, [buildStateMap]);

  // COMP-VIS-1: Marching ants animation for active relay edges
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    // Always clear relay classes first (handles toggle-off and stale edges)
    cy.edges('[?isRelayEdge]').removeClass('relay-active relay-result');

    if (!showAgentTopology || !agentOverlay?.activeEdgeIds?.size) return;
    // Build agent ID set for parent resolution (mirrors graphOpsOverlays logic)
    const agentIdSet = new Set((spawnedAgents || []).map(a => a.agentId));
    const resolveNodeId = (id) => {
      if (id === 'session') return 'agent-session';
      return agentIdSet.has(id) ? `agent-${id}` : 'agent-session';
    };

    for (const edgeId of agentOverlay.activeEdgeIds) {
      const edge = cy.getElementById(edgeId);
      if (edge.length) {
        const latestRelay = agentRelays?.findLast(r => {
          const fromId = resolveNodeId(r.fromAgentId);
          const toId = resolveNodeId(r.toAgentId);
          const eid = r.direction === 'dispatch'
            ? `relay-${fromId}-${toId}`
            : `relay-${toId}-${fromId}`;
          return eid === edgeId;
        });
        edge.addClass(latestRelay?.direction === 'result' ? 'relay-result' : 'relay-active');
      }
    }

    // Animate dash offset for marching ants effect
    const interval = setInterval(() => {
      const edges = cy.edges('.relay-active, .relay-result');
      if (!edges.length) return;
      const offset = (Date.now() / 20) % 100;
      edges.style('line-dash-offset', -offset);
    }, 50);

    return () => clearInterval(interval);
  }, [showAgentTopology, agentOverlay?.activeEdgeIds, agentRelays]);

  // COMP-UX-1c: Badge positions from cy node rendered positions
  const updateBadgePositions = useCallback(() => {
    const cy = cyRef.current;
    if (!cy || !buildStateMap || Object.keys(buildStateMap).length === 0) {
      setBadgePositions([]);
      return;
    }
    const badges = [];
    for (const [featureCode, state] of Object.entries(buildStateMap)) {
      if (state !== 'gate_pending' && state !== 'error' && state !== 'building') continue;
      const node = codeNodes(cy, featureCode);
      if (!node.length) continue;
      const pos = node.renderedPosition();
      const w = node.renderedOuterWidth();
      badges.push({
        featureCode, state,
        x: pos.x + w / 2 - 6,
        y: pos.y - node.renderedOuterHeight() / 2 - 6,
        nodeId: node.id(),
      });
    }
    setBadgePositions(badges);
  }, [buildStateMap]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.on('render pan zoom', updateBadgePositions);
    updateBadgePositions();
    return () => { cy.removeListener('render pan zoom', updateBadgePositions); };
  }, [updateBadgePositions]);

  // COMP-AUDIT-18: open at a readable zoom, once per mount. cytoscape is rebuilt on
  // every `elements` change, so a ref guard keeps later rebuilds on today's
  // fit-everything behaviour. An empty graph does not use the guard up.
  // The initial layout may report twice on one cytoscape instance (layoutstop and the sync
  // fit); both re-apply, so the later fit never undoes the readable zoom. A later instance does not.
  const readableAppliedRef = useRef(false);
  const readableCyRef = useRef(null);
  const featureCodeRef = useRef(featureCode);
  featureCodeRef.current = featureCode;
  const applyReadableViewport = useCallback((cy) => {
    if (readableAppliedRef.current && readableCyRef.current !== cy) return;
    const leaves = cy.nodes('[status]').filter(n => !n.data('isAgentNode') && !n.data('isIdeaNode'));
    if (leaves.length === 0) return;
    readableAppliedRef.current = true;
    readableCyRef.current = cy;
    const posOf = (n) => (n && n.length ? n.position() : null);
    const code = featureCodeRef.current;
    const focusedNode = code ? leaves.filter(n => n.data('featureCode') === code)[0] : null;
    const inProgressNode = leaves.filter(n => n.data('status') === 'in_progress' && n.data('itemType') === 'feature')[0];
    const { zoom, centre } = graphInitialViewport({
      fittedZoom: cy.zoom(),
      candidates: {
        focused: posOf(focusedNode),
        inProgress: posOf(inProgressNode),
        largestGroup: largestGroupCentre(leaves.map(n => ({ group: n.data('group'), ...n.position() }))),
      },
    });
    if (zoom === cy.zoom() && !centre) return;
    const target = centre || cy.elements().boundingBox();
    const cx = centre ? centre.x : (target.x1 + target.x2) / 2;
    const cyy = centre ? centre.y : (target.y1 + target.y2) / 2;
    cy.viewport({ zoom, pan: { x: cy.width() / 2 - cx * zoom, y: cy.height() / 2 - cyy * zoom } });
  }, []);

  // ─── Actions ────────────────────────────────────────────────────────────


  const handleFit = useCallback(() => cyRef.current?.fit(undefined, 40), []);
  const handleZoomIn = useCallback(() => {
    const cy = cyRef.current;
    if (cy) cy.zoom({ level: cy.zoom() * 1.3, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }, []);
  const handleZoomOut = useCallback(() => {
    const cy = cyRef.current;
    if (cy) cy.zoom({ level: cy.zoom() / 1.3, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }, []);

  // COMP-COCKPIT-10, F-04: the export holds what is on screen, or the picked item and what it is linked to. The page
  // names the items and says how they were chosen; the server renders them from its own records.
  const picked = filteredItems.find((i) => i.id === selectedItemId) ?? null;
  const exportBody = (onlyPicked) => {
    if (onlyPicked) {
      const near = new Set([picked.id]);
      for (const c of filteredConnections) if (c.fromId === picked.id || c.toId === picked.id) near.add(c.fromId).add(c.toId);
      return { ids: [...near], filter: `Only ${itemTitle(picked).slice(0, 120)} and what it is linked to` };
    }
    const groups = [...new Set(nonDocItems.map(getGroup))].filter((g) => !hiddenGroups?.has(g));
    const said = [
      exportNote,
      `Status: ${STATUS_FILTERS.find((f) => f.key === statusFilter)?.label ?? 'All'}`,
      hiddenGroups?.size ? `Groups: ${groups.join(', ') || 'none'}` : null,
      visibleTracks ? `Tracks: ${[...visibleTracks].join(', ') || 'none'}` : null,
      showIdeas || showAgentTopology ? 'Ideas and agents on the map are not in the export' : null,
    ].filter(Boolean).join('. ');
    return { ids: filteredItems.map((i) => i.id), filter: said.length > 600 ? `${said.slice(0, 599)}…` : said };
  };
  const postExport = (url, body) => wsFetch(url, {
    method: 'POST',
    headers: withComposeToken({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const exportFailed = (what, err) => {
    console.error('[graph-export]', err);
    notify(`${what} The server did not answer as expected. Try again in a moment.`, 'error');
  };
  const handleExportOpen = async (onlyPicked = false) => {
    // Opened at the click, filled when the answer is there: a tab opened later would be blocked.
    const tab = window.open('', '_blank');
    if (!tab) return notify('The browser blocked the new tab. Allow pop-ups for this page, then export again.', 'error');
    try {
      const res = await postExport(exportFrom, exportBody(onlyPicked));
      if (!res.ok) {
        const refused = await res.json();
        tab.close();
        if (!refused.code) throw new Error(refused.error || `HTTP ${res.status}`);
        return notify(refused.error, 'error');
      }
      const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
      tab.opener = null;
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      tab.close();
      exportFailed('The map was not exported.', err);
    }
  };
  // F-05: a file that is there already may be the person's own. They are asked, and the answer counts for that file only.
  const handleExportSave = async () => {
    const wanted = exportBody(false);
    try {
      let res = await postExport(`${GRAPH_EXPORT}/save`, wanted);
      let body = await res.json();
      if (body.code === 'file_exists') {
        const yes = await confirm({
          title: 'Replace the file that is there?',
          body: `The project already has a ${body.file}, last changed ${new Date(body.changedAt).toLocaleString()}. It may be a page of your own. Replacing it cannot be undone here.`,
          confirmLabel: 'Replace the file',
        });
        if (!yes) return notify('Nothing was saved. The file is as it was.', 'info');
        res = await postExport(`${GRAPH_EXPORT}/save`, { ...wanted, replace: body.fileVersion });
        body = await res.json();
      }
      if (res.ok && body.ok) notify(`Saved ${body.items} items as ${body.file}, map version ${body.revision.slice(0, 8)}`, 'info');
      else if (body.code === 'file_changed') notify('The file was changed after you were asked, so it was left as it is. Save again to look at it anew.', 'error');
      else if (body.code) notify(body.error, 'error');
      else throw new Error(body.error || `HTTP ${res.status}`);
    } catch (err) {
      exportFailed('The map was not saved.', err);
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────

  return (
    <div data-visual="panel" className="flex-1 flex flex-col min-h-0" style={{ background: '#0f172a' }}>
      {/* Toolbar */}
      <div className="shrink-0" style={{ background: '#1e293b', borderBottom: '1px solid #334155' }}>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span style={{ fontSize: 11, color: '#b1bfd4' }}>Status:</span>
            {STATUS_FILTERS.map(f => (
              <FilterBtn key={f.key} active={statusFilter === f.key} onClick={() => setStatusFilter(f.key)}>
                {f.label}
              </FilterBtn>
            ))}
            <Sep />
            <span style={{ fontSize: 11, color: '#b1bfd4', whiteSpace: 'nowrap' }}>
              {filteredItems.length} items &middot; {filteredConnections.length} edges
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <ExpandVisual name="Dependency graph" />
            <GroupsPopover items={items} hiddenGroups={hiddenGroups} onToggleGroup={onToggleGroup} />
            <FilterBtn active={grouped} onClick={() => setGrouped(!grouped)}>Group</FilterBtn>
            <FilterBtn active={compact} onClick={() => setCompactChoice(!compact)}
              title={compact ? 'Restore the original layout' : 'Pack groups tightly without changing the original layout'}>Compact</FilterBtn>
            <FilterBtn active={showAgentTopology} onClick={() => setShowAgentTopology(v => !v)} title="Show/hide agent topology">Agents</FilterBtn>
            <FilterBtn active={showIdeas} onClick={() => setShowIdeas(v => !v)} title="Show/hide idea nodes (connected to features via mapsTo)">Ideas</FilterBtn>
            <Sep />
          <CtrlBtn onClick={handleZoomOut} title="Zoom out">&minus;</CtrlBtn>
          <CtrlBtn onClick={handleFit} title="Fit to view">Fit</CtrlBtn>
          <CtrlBtn onClick={handleZoomIn} title="Zoom in">+</CtrlBtn>
          <Sep />
          <CtrlBtn onClick={() => handleExportOpen()} title="Open the items on screen as a page of their own, in a new tab">Export</CtrlBtn>
          {picked ? <CtrlBtn onClick={() => handleExportOpen(true)} title="Open only the picked item and what it is linked to, in a new tab">Export picked</CtrlBtn> : null}
          {readOnly ? null : <CtrlBtn onClick={handleExportSave} title="Save the items on screen as docs/roadmap-graph.html in the project">Save HTML</CtrlBtn>}
          <Sep />
          <FilterBtn active={showLegend} onClick={() => setShowLegend(!showLegend)}>Legend</FilterBtn>
          </div>
        </div>
        <SavedLayoutNote layout={savedLayout} version={mapVersion} used={usesSaved} />
      </div>

      {/* COMP-UX-2b / COMP-COCKPIT-5: empty state — distinguish empty project
          (offer a create-feature CTA) from filters excluding everything. */}
      {filteredItems.length === 0 && !showAgentTopology ? (
        <div className="flex-1 flex items-center justify-center">
          <div style={{ textAlign: 'center' }}>
            {isEmptyProject ? (
              <>
                <div className="text-sm text-foreground mb-1">No items in the tracker</div>
                <div className="text-xs text-muted-foreground mb-2">Open Roadmap to see planned features, including those without tracker items.</div>
                {onCreateFeature && (
                  <button
                    onClick={onCreateFeature}
                    style={{ fontSize: 11, color: '#e2e8f0', background: '#1e293b', border: '1px solid #334155', borderRadius: 6, padding: '5px 12px', cursor: 'pointer' }}
                  >
                    Create a feature
                  </button>
                )}
              </>
            ) : (
              <>
                <div style={{ fontSize: 12, color: '#64748b', marginBottom: 6 }}>No items match the current filters</div>
                <div style={{ fontSize: 11, color: '#475569' }}>Try adjusting the status or group filters</div>
              </>
            )}
          </div>
        </div>
      ) : (
      /* Graph + overlays */
      <div className="flex-1 relative min-h-0">
        <div ref={containerRef} className="w-full h-full" />

        {/* Legend */}
        {showLegend && (
          <div style={{
            position: 'absolute', bottom: 16, left: 16, zIndex: 10,
            background: '#1e293b', border: '1px solid #334155',
            borderRadius: 8, padding: '10px 13px', fontSize: 11,
            maxHeight: 'calc(100% - 32px)', overflowY: 'auto',
          }}>
            <LegendSection title="Types">
              {Object.entries(TYPE_COLORS).map(([type, color]) => (
                <LegendRow key={type}><LegendDot color={color} />{type}</LegendRow>
              ))}
            </LegendSection>
            <LegendSep />
            <LegendSection title="Status">
              {Object.entries(STATUS_HEX).map(([status, color]) => (
                <LegendRow key={status}><LegendDot color={color} />{status.replace('_', ' ')}</LegendRow>
              ))}
            </LegendSection>
            <LegendSep />
            <LegendSection title="Edges">
              {Object.entries(EDGE_CONFIG).map(([type, cfg]) => (
                <LegendRow key={type}>
                  <svg width="22" height="6" style={{ flexShrink: 0 }}>
                    <line x1="0" y1="3" x2="22" y2="3" stroke={cfg.color} strokeWidth="1.5"
                      strokeDasharray={cfg.style === 'dashed' ? '6,3' : 'none'} />
                  </svg>
                  {type}
                </LegendRow>
              ))}
            </LegendSection>
            <LegendSep />
            <div style={{ fontSize: 10, color: '#475569' }}>
              Border weight = confidence<br />
              Click node to trace deps
            </div>
          </div>
        )}

        <Tooltip data={tooltip} />

        {groupPopover && (
          <GroupChangePopover
            data={groupPopover}
            onClose={() => setGroupPopover(null)}
            onApply={(newGroup) => {
              const { itemId, currentGroup } = groupPopover;
              setGroupPopover(null);
              onUpdate?.(itemId, { group: newGroup || null }, { group: currentGroup || null });
            }}
          />
        )}

        {/* COMP-UX-1c: Badge overlays */}
        {badgePositions.map(badge => (
          <BuildBadge
            key={badge.featureCode}
            badge={badge}
            onClick={
              badge.state === 'gate_pending'
                ? () => setGatePopover(gatePopover?.nodeId === badge.nodeId ? null : { code: badge.featureCode, nodeId: badge.nodeId })
                : badge.state === 'error'
                  ? () => onSelect(badge.nodeId)
                  : undefined
            }
          />
        ))}

        {/* COMP-UX-1c: Gate popover */}
        {gatePopover && (
          <GatePopover
            key={gatePopover.nodeId}
            featureCode={gatePopover.code}
            gates={gates}
            items={items}
            badgePositions={badgePositions}
            onResolve={async (gateId, outcome, comment, ref) => {
              const result = resolveGate ? await resolveGate(gateId, outcome, comment, decisionOpts(ref)) : null;
              if (result?.error) { if (!result.notified) notify(`Resolve gate failed. ${result.error}`, 'error'); }
              else setGatePopover(null);
            }}
            onClose={() => setGatePopover(null)}
          />
        )}
      </div>
      )}
    </div>
  );
}

// ─── Graph helpers ──────────────────────────────────────────────────────────

function highlightChain(cy, node) {
  cy.elements().removeClass('dimmed highlighted');
  const connected = node
    .union(node.predecessors('node[status]'))
    .union(node.successors('node[status]'));
  const connectedEdges = connected.edgesWith(connected);
  cy.nodes('[status]').not(connected).addClass('dimmed');
  cy.edges().not(connectedEdges).addClass('dimmed');
  node.addClass('highlighted');
}

// ─── Small layout components ────────────────────────────────────────────────

function LegendSection({ title, children }) {
  return (
    <>
      <div style={{
        fontSize: 10, color: '#64748b', textTransform: 'uppercase',
        letterSpacing: '0.08em', marginBottom: 5, fontWeight: 700,
      }}>{title}</div>
      {children}
    </>
  );
}

function LegendSep() {
  return <div style={{ height: 1, background: '#334155', margin: '6px 0' }} />;
}

function LegendRow({ children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 3, color: '#94a3b8' }}>
      {children}
    </div>
  );
}

function LegendDot({ color }) {
  return <div style={{ width: 10, height: 10, borderRadius: 2, background: color, flexShrink: 0 }} />;
}

if (import.meta.hot) import.meta.hot.accept();
