/**
 * AttentionQueueSidebar.jsx
 *
 * COMP-UI-2: Live attention-queue sidebar.
 *
 * Replaces AppSidebar with a focused layout that surfaces:
 *   • Active build status (step + progress bar)
 *   • Pending gates queue
 *   • (Blocked items queue removed by COMP-UI-DROP-FIRST-1 item 1)
 *   • Compact stats row
 *   • Global phase filter (wired to useVisionStore — affects all views)
 *   • View navigation (all existing views preserved)
 *   • Agent telemetry panel (preserved from AppSidebar)
 *   • PROJECTS (FleetProjectsSection) in every room (COMP-COCKPIT-FLEET-PROJECTS-2; GROUPS moved to the Roadmap graph toolbar)
 *   • Needs attention (COMP-SUBAPP-ATTENTION-1): the inbox's Stratum gate, Compose gate and Cadence rows, one ranked list
 */

import React from 'react';
import {
  Search, Bell, Shield, Lightbulb,
} from 'lucide-react';
import { Input } from '@/components/ui/input.jsx';
import { ScrollArea } from '@/components/ui/scroll-area.jsx';
import { Separator } from '@/components/ui/separator.jsx';
import AgentPanel from './AgentPanel.jsx';
import { togglePhase } from './attentionQueueState.js';
import { useIdeaboxStore } from './useIdeaboxStore.js';
import FleetProjectsSection from './FleetProjectsSection.jsx';
import { useNotifySources } from '../cockpit/notify/useNotifySources.js';
import { attentionList } from '../cockpit/notify/notifyLogic.js';
import { openRow } from '../cockpit/notify/NotifyChip.jsx';
import { useNavigation } from '../../lib/navigation.jsx';
import { fmtAge } from '../cockpit/fleetLogic.js';

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/**
 * NeedsAttentionSection — COMP-SUBAPP-ATTENTION-1 (row 307): ONE ranked list of the inbox's gate and Cadence rows. It reads
 * the chip's own `useNotifySources()` (one shared read), so its rows, order and keys are the tray's (`attentionList`), and a
 * row opens what the tray's Open opens (`openRow`). A source that did not answer is named; the list never says nothing waits.
 */
export function NeedsAttentionSection({ onViewChange }) {
  const { loading, collected } = useNotifySources();
  const nav = useNavigation();
  const [expanded, setExpanded] = React.useState(false);
  const { rows, unknown } = React.useMemo(() => attentionList(collected), [collected]);
  if (loading || (rows.length === 0 && unknown.length === 0)) return null;
  const visible = expanded ? rows : rows.slice(0, 5);
  const overflow = rows.length - 5;
  return (
    <div className="px-2 mb-2" data-testid="needs-attention">
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider px-2 mb-1" style={{ color: 'hsl(var(--muted-foreground))' }}>
        Needs attention
        <span className="ml-auto tabular-nums" data-testid="needs-attention-count">{rows.length}</span>
      </p>
      {visible.map((r) => (
        <button
          type="button"
          data-testid="needs-attention-row"
          data-key={r.key}
          data-kind={r.kind}
          key={r.key}
          onClick={() => openRow(r, { nav, onNavigate: onViewChange })}
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors hover:bg-sidebar-accent/50"
          style={{ color: 'hsl(var(--muted-foreground))' }}
          title={[r.title, r.sourceLabel, r.detail].filter(Boolean).join(' · ')}
        >
          {r.kind === 'stratum-gate' || r.kind === 'compose-gate'
            ? <Shield className="h-3 w-3 shrink-0" style={{ color: 'hsl(var(--warning))' }} />
            : <Bell className="h-3 w-3 shrink-0" style={{ color: r.severity === 'critical' ? 'hsl(var(--destructive))' : 'hsl(var(--warning))' }} />}
          <span className="truncate flex-1 text-left">{r.title}</span>
          {r.since != null && <span className="shrink-0 text-[9px] tabular-nums">{fmtAge(r.since)}</span>}
        </button>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center px-2 py-0.5 text-[10px] rounded-md hover:bg-sidebar-accent/50 transition-colors"
          style={{ color: 'hsl(var(--muted-foreground))' }}
        >
          {expanded ? 'Show less' : `+${overflow} more`}
        </button>
      )}
      {unknown.length > 0 && (
        <div data-testid="needs-attention-unknown" className="px-2 py-0.5 text-[10px]" style={{ color: 'hsl(var(--muted-foreground))' }}>
          {rows.length ? 'Also unavailable' : 'Could not read'}: {unknown.join(', ')}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// IdeasSection — shows untriaged idea count, click navigates to ideabox
// ---------------------------------------------------------------------------

function IdeasSection({ onViewChange }) {
  const ideas = useIdeaboxStore(s => s.ideas);
  const untriagedCount = React.useMemo(
    () => ideas.filter(i => !i.priority || i.priority === '—').length,
    [ideas],
  );

  if (untriagedCount === 0) return null;

  return (
    <div className="px-2 mb-2">
      <p
        className="text-[10px] font-medium uppercase tracking-wider px-2 mb-1"
        style={{ color: 'hsl(var(--muted-foreground))' }}
      >
        Ideas
      </p>
      <button
        onClick={() => onViewChange?.('ideabox')}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors hover:bg-sidebar-accent/50"
        style={{ color: 'hsl(var(--muted-foreground))' }}
        title="View untriaged ideas"
      >
        <Lightbulb className="h-3 w-3 shrink-0 text-amber-400" />
        <span className="flex-1 text-left">{untriagedCount} untriaged</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AttentionQueueSidebar
// ---------------------------------------------------------------------------

/**
 * AttentionQueueSidebar
 *
 * Props:
 *   items            VisionItem[]
 *   gates            Gate[]
 *   activeBuild      ActiveBuild | null
 *   onViewChange     (viewKey: string) => void  ← used by attention overflow link
 *   selectedPhase    string | null          ← from useVisionStore (global)
 *   onPhaseSelect    (phase: string|null) => void  ← calls store's setSelectedPhase
 *   searchQuery      string
 *   onSearchChange   (query: string) => void
 *   connected        boolean
 *   agentActivity    Activity[]
 *   agentErrors      Error[]
 *   sessionState     SessionState | null
 *   onSelectItem     (itemId: string) => void
 *   projectsMode     'lane' | 'project'  ← FleetProjectsSection mode (projectsModeFor(room))
 *   projectRoot      string   ← the cockpit's project, highlighted in project mode
 *   noProjectLane    string | null  ← the project-less lane a project room is showing
 *   onSelectProject  (lane, root|null) => void
 *   switchRefused    string | null  ← the lane whose project the last row click could not open
 */
function AttentionQueueSidebar({
  storageScope,
  items,
  gates,
  activeBuild,
  onViewChange,
  selectedPhase,
  onPhaseSelect,
  selectedTrack: selectedTrackProp,
  onTrackSelect,
  visibleTracks,
  onToggleVisibleTrack,
  onShowAllTracks,
  searchQuery,
  onSearchChange,
  connected,
  agentActivity,
  agentErrors,
  spawnedAgents,
  agentRelays,
  sessionState,
  onSelectItem,
  onStopAgent,
  widthPx,
  projectsMode = 'lane',
  projectRoot = null,
  noProjectLane = null,
  onSelectProject,
  switchRefused = null,
}) {

  const handlePhaseClick = React.useCallback((phaseKey) => {
    if (onPhaseSelect) onPhaseSelect(togglePhase(selectedPhase, phaseKey));
  }, [onPhaseSelect, selectedPhase]);

  return (
    <aside className="shrink-0 flex flex-col bg-sidebar border-r border-sidebar-border" style={{ width: widthPx ?? 208 }}>

      {/* ── Header ── */}
      {/* Counters + agent pill live in the top bar (COMP-COCKPIT-HEADER-COUNTERS-1) */}
      {!connected && (
      <div className="p-3 pb-2">
        <div className="mb-1">
          <span className="text-[10px] text-destructive">disconnected</span>
        </div>
      </div>
      )}

      {/* ── Agent telemetry (isolated to avoid re-render churn) ── */}
      <AgentPanel
        agentActivity={agentActivity}
        agentErrors={agentErrors}
        sessionState={sessionState}
        onSelectItem={onSelectItem}
        onStopAgent={onStopAgent}
        spawnedAgents={spawnedAgents}
        agentRelays={agentRelays}
      />

      {/* ── Needs attention: gates and Cadence rows, the inbox's rank (COMP-SUBAPP-ATTENTION-1) ── */}
      <NeedsAttentionSection onViewChange={onViewChange} />

      {/* COMP-UI-DROP-FIRST-1 item 1: the "Blocked features" list is gone; it listed Compose's own roadmap items, which
          the Roadmap view's filters list. */}

      {/* ── Ideas section (untriaged ideas count) ── */}
      <IdeasSection onViewChange={onViewChange} />

      {/* ── Search ── */}
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-7 pl-7 text-xs bg-sidebar"
          />
        </div>
      </div>

      <Separator className="bg-sidebar-border" />

      {/* ── PROJECTS in every room (COMP-COCKPIT-FLEET-PROJECTS-2) ── */}
      <ScrollArea className="flex-1">
        {/* A fixed width: the Radix viewport's table wrapper otherwise grows to the longest label and pushes each
            row's up / down / remove buttons out of view (seen in FLEET-PROJECTS-1's Fleet shot). */}
        <div className="p-2" style={{ width: (widthPx ?? 208) - 1 }}>
          <FleetProjectsSection
            onViewChange={onViewChange}
            mode={projectsMode}
            projectRoot={projectRoot}
            noProjectLane={noProjectLane}
            onSelectProject={onSelectProject}
            switchRefused={switchRefused}
          />
        </div>
      </ScrollArea>
    </aside>
  );
}

export default AttentionQueueSidebar;
