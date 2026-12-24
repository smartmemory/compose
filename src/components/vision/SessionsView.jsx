import React, { useState, useMemo } from 'react';
import { Search, Activity } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { WORK_TYPE_COLORS, AGENTS, SESSION_STATUS_COLORS, SESSION_AGENT_COLORS } from './constants.js';
import { filterSessions, relativeTime } from './vision-logic.js';
import StatusBadge from './shared/StatusBadge.jsx';
import AgentAvatar from './shared/AgentAvatar.jsx';
import RelativeTime from './shared/RelativeTime.jsx';
import EmptyState from './shared/EmptyState.jsx';
import FleetView from '../cockpit/FleetView.jsx';
import { anyReaderUp } from '../cockpit/fleetLogic.js';
import { useFleet } from '../../lib/fleetPoller.js';
import { sessionLink, featureBindings } from './sessionFeature.js';
import PaneSwitcher from '../cockpit/PaneSwitcher.jsx';
import useKeptFilter from '../../lib/useKeptFilter.js';

/**
 * SessionsView — Browse and filter agent sessions.
 *
 * Props:
 *   sessions     — from useVisionStore().sessions
 *   items        — from useVisionStore().items (for feature-code → item lookup)
 *   onSelectItem — (itemId) => void
 *   pane         — 'sessions' | 'fleet' (COMP-COCKPIT-12), controlled with onPaneChange; the Ops strip pills open 'fleet'
 *
 * Note: visionState WS payload does not yet include sessions. This component
 * renders an empty state gracefully until server-side broadcast is extended.
 */
export default function SessionsView({ confirmed = false, sessions = [], items = [], onSelectItem, featureCode, focusActive, pane, onPaneChange, focusedSessionId, onClearSessionFocus }) {
  // COMP-COCKPIT-12: Fleet pane. Hidden when every Fleet reader is down (the route logs the outage once).
  const fleet = useFleet();
  const fleetShown = fleet.loading && !fleet.data ? true : anyReaderUp(fleet.data);
  const [ownPane, setOwnPane] = useState('sessions');
  const activePane = onPaneChange ? (pane ?? 'sessions') : ownPane;
  const setPane = onPaneChange ?? setOwnPane;
  const showFleet = activePane === 'fleet' && fleetShown;
  const [search, setSearch] = useKeptFilter(['sessions', 'search']);
  const [agentFilter, setAgentFilter] = useKeptFilter(['sessions', 'agent'], 'all');
  const [statusFilter, setStatusFilter] = useKeptFilter(['sessions', 'status'], 'all');

  const bindings = useMemo(() => featureBindings(items), [items]);
  const activeCount = useMemo(
    () => sessions.filter(s => s.status === 'active').length,
    [sessions]
  );

  const filtered = useMemo(() => {
    if (focusedSessionId) return sessions.filter(s => s.id === focusedSessionId);
    let result = filterSessions(sessions, { search, agentFilter, statusFilter });
    // COMP-UX-2a: Feature focus filter
    if (focusActive && featureCode) {
      result = result.filter(s =>
        s.featureCode === featureCode || s.feature_code === featureCode
      );
    }
    return result;
  }, [sessions, search, agentFilter, statusFilter, focusActive, featureCode, focusedSessionId]);

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {fleetShown && (
        <PaneSwitcher
          panes={[{ key: 'sessions', label: 'Compose agent sessions', testId: 'sessions-pane-sessions' }, { key: 'fleet', label: 'Fleet', testId: 'sessions-pane-fleet' }]}
          active={showFleet ? 'fleet' : 'sessions'}
          onChange={setPane}
          label="Sessions panes"
        />
      )}
      {showFleet ? <FleetView fleet={fleet} /> : (<>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border shrink-0">
        {/* Active count */}
        <div className="flex items-center gap-1 text-[10px]">
          <span className={cn(
            'w-2 h-2 rounded-full',
            activeCount > 0 ? 'bg-emerald-400' : 'bg-slate-600'
          )} />
          <span className="text-muted-foreground">{activeCount} active</span>
        </div>

        <div className="h-4 w-px bg-border" />

        {focusedSessionId ? (
          <button type="button" onClick={onClearSessionFocus} className="text-xs text-accent hover:underline">
            Clear session selection
          </button>
        ) : (
          <>
            {/* Search */}
            <div className="relative">
              <Search className="absolute left-1.5 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="text-xs pl-5 pr-2 py-0.5 h-6 rounded bg-muted text-foreground border border-border w-32"
              />
            </div>

            {/* Agent filter */}
            <select
              value={agentFilter}
              onChange={e => setAgentFilter(e.target.value)}
              className="text-xs px-1.5 py-0.5 h-6 rounded bg-muted text-foreground border border-border cursor-pointer"
            >
              <option value="all">All agents</option>
              {AGENTS.filter(a => a !== 'unassigned').map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>

            {/* Status filter */}
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="text-xs px-1.5 py-0.5 h-6 rounded bg-muted text-foreground border border-border cursor-pointer"
            >
              <option value="all">All status</option>
              {['active', 'completed', 'failed', 'paused'].map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>

          </>
        )}

        <span className="ml-auto text-[10px] text-muted-foreground">
          {filtered.length}/{sessions.length}
        </span>
      </div>

      {/* Session list */}
      <div className="flex-1 overflow-auto">
        {filtered.length === 0 && (
          <EmptyState
            icon={Activity}
            title={focusedSessionId ? "Session is no longer available" : sessions.length > 0 ? "No session matches" : "No sessions"}
            description={focusedSessionId ? undefined : sessions.length > 0 ? "Change the search or the filters to see the other sessions." : "Sessions appear when agents start working"}
            className="py-8"
          />
        )}
        {filtered.map(session => (
          <SessionRow
            key={session.id}
            session={session}
            link={sessionLink(session, bindings, confirmed)}
            onSelectItem={onSelectItem}
          />
        ))}
      </div>
      </>)}
    </div>
  );
}

function SessionRow({ session, link, onSelectItem }) {
  const workType = session.workType || session.work_type;
  const { code, id, reason } = link;
  const startedAt = session.startedAt || session.created_date;
  const workTypeCls = WORK_TYPE_COLORS[workType] || WORK_TYPE_COLORS.exploring;

  return (
    <div data-testid="session-row" className="flex flex-col gap-1 px-3 py-2.5 border-b border-border/50 hover:bg-muted/30 transition-colors">
      {/* Row 1: agent avatar + status badge + work type + feature code + relative time */}
      <div className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
        <AgentAvatar agent={session.agent} size="sm" className="shrink-0" />
        <StatusBadge status={session.status} className="shrink-0" />
        {workType && (
          <span className={cn('text-[10px] px-1.5 py-0.5 rounded', workTypeCls)}>
            {workType}
          </span>
        )}
        {/* COMP-UI-LINKS-2: a feature code with no roadmap item is text that says why, never a dead button */}
        {id && onSelectItem ? (
          <button
            type="button"
            onClick={() => onSelectItem(id)}
            className="text-[10px] font-mono text-blue-400 hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-blue-400 cursor-pointer"
          >
            {code}
          </button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {code && <span className="font-mono">{code} · </span>}{reason || 'Feature detail unavailable'}
          </span>
        )}
        <RelativeTime date={startedAt} className="ml-auto text-[10px] shrink-0" />
      </div>

      <details className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        <summary className="cursor-pointer">Session details</summary>
        <p>Session ID · {session.id || 'Not recorded'}</p>
        <p>Started · {Number.isFinite(Date.parse(startedAt)) ? new Date(startedAt).toLocaleString() : 'Time unknown'}</p>
      </details>
      {/* Row 2: summary */}
      {session.summary && (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{session.summary}</p>
      )}

      {/* Row 3: counters */}
      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
        <span>📄 {session.reads ?? 0}</span>
        <span>📤 {session.writes ?? 0}</span>
        <span className={(session.errors ?? 0) > 0 ? 'text-red-400' : undefined}>
          ⚠ {session.errors ?? 0}
        </span>
      </div>
    </div>
  );
}
