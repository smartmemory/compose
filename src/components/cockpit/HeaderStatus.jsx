/**
 * HeaderStatus.jsx
 *
 * COMP-UI-DROP-FIRST-1 item 1: the item counters ("Compose: N items") are removed; only the agent-status pill stays.
 * COMP-COCKPIT-HEADER-COUNTERS-1: the item counters and the agent-status pill,
 * moved from the top of the left bar into the top status bar.
 *
 * COMP-COCKPIT-WHAT-LINE-1 (supersedes the width rules of HEADER-COUNTERS-1 and the one-string pill label of
 * PROCESS-DATA-1): the header names what each answer covers. The counters are ONE chip, "Compose: N items", with the
 * active / blocked / gates breakdown beside it. The pill has two labelled parts: "Compose agent: <state>" (this
 * app's own agent, from the `compose:agent-status` event) and "Fleet: <n sessions busy · n jobs | quiet | unknown>"
 * (the shared /api/fleet poll through `runningNow`). Words never drop at a breakpoint any more; sm_status down reads
 * "Fleet: unknown", muted, with no error text.
 * COMP-COCKPIT-SOURCE-FAULTS-1 (WHAT-LINE M1): a failed /api/fleet refresh is not sm_status down. The retained last
 * good body is not counted; the fleet part reads "Fleet unreadable since HH:MM" (SourceNote, reason in the title).
 * Both mount in the thin status row under the tab row (`App.jsx`, testid `header-status-strip`): with every word shown they need
 * ~500 px and the tab row has ~220 px left at 1440, so beside the tabs they painted over the ⌘K hint.
 * COMP-DAYVIEW-DESIGN-FIX-1 U3 (M14): the strip is `justify-end`, so at 400 px children that would not shrink spilled off its
 * LEFT edge ("d Compose agent: Idle"). The counters and the pill now shrink (counters first) and end in an ellipsis, with
 * every word in the title; the notification chip beside them keeps its width. Nothing is hidden past the left edge.
 */

import React from 'react';
import { useFleet } from '../../lib/fleetPoller.js';
import { runningNow } from './fleetLogic.js';
import { useAgentState } from './what/useAgentState.js';
import { useVisionStore } from '../vision/useVisionStore.js';
import StatusReadings from './StatusReadings.jsx';
import SourceNote from './SourceNote.jsx';
import { shortStamp } from '../../overview/model.js';

/** The agents started from Compose that run right now (the list the Agents panel shows), in words; '' when none does (A08 F9). */
const useStartedAgents = () => {
  const n = useVisionStore((s) => (s.spawnedAgents ?? []).filter((a) => a.status === 'running').length);
  return n > 0 ? n + (n === 1 ? ' agent running' : ' agents running') : '';
};

export function AgentStatusPill({ wrap = false }) {
  const agentState = useAgentState();
  const fleetSrc = useFleet();
  const fleet = fleetSrc.error ? null : fleetSrc.data; // retained data after a failed refresh is not a current count
  const now = React.useMemo(() => runningNow(fleet, agentState), [fleet, agentState]);
  const started = useStartedAgents();
  const working = now.composeWorking || started !== '';
  const fleetBusy = now.fleetKnown && now.busy + now.jobs > 0;
  const agentText = wrap ? 'Compose agent events · '+(now.composeWorking ? now.composeLabel : started || 'No current activity reported') : `Compose agent: ${now.composeWorking ? now.composeLabel : started || now.composeLabel}`;
  const loading = fleetSrc.loading && (!fleet || fleet.sources?.sm_status?.pending);
  const fleetText = `Fleet: ${now.oldAt ? 'old reading · ' + shortStamp(now.oldAt) : now.text || (now.fleetKnown ? 'quiet' : loading ? 'loading…' : 'unknown')}${fleet?.refreshing?.includes('sm_status') ? ' · refreshing' : ''}`;
  return (
    <span data-testid="header-agent-pill" className={wrap ? "flex min-w-0 flex-col items-start gap-1 text-[12px] font-medium" : "flex min-w-0 shrink items-center gap-1.5 text-[11px] font-medium"}>
      <span
        className="w-1.5 h-1.5 rounded-full shrink-0"
        style={{
          background: working ? 'var(--color-category-writing)' : fleetBusy ? 'hsl(var(--primary))' : 'hsl(var(--success))',
          animation: working || fleetBusy ? 'pulse 1.5s ease-in-out infinite' : 'none',
        }}
      />
      <span
        data-testid="header-agent-status"
        className={wrap ? "min-w-0 [overflow-wrap:anywhere]" : "min-w-0 truncate"}
        style={{ color: working ? 'var(--color-category-writing)' : 'hsl(var(--muted-foreground))' }}
        title={agentText}
        aria-label={agentText}
      >
        {agentText}
      </span>
      {fleetSrc.error ? <SourceNote source="Fleet" state={fleetSrc} compact /> : (
        <span
          data-testid="header-agent-fleet"
          className={`min-w-0 ${wrap ? '[overflow-wrap:anywhere]' : 'truncate'} ${now.fleetKnown ? '' : 'opacity-60'}`}
          style={{ color: fleetBusy ? 'hsl(var(--primary))' : 'hsl(var(--muted-foreground))' }}
          title={fleetText}
          aria-label={fleetText}
        >
          {fleetText}
        </span>
      )}
    </span>
  );
}

/**
 * COMP-OVERVIEW-1 fix r2 (Astra Q4): the agent and fleet detail behind one labelled "Status" control. The button always
 * says "Status" plus a short state; a failure (fleet unreadable, agent error) is written on the button itself in the
 * caution colour, never only inside the panel. The panel holds the full, wrapped lines.
 */
export function statusSummary(now, fleetError, agentState, started = '', loading = false) {
  const agentFailed = /fail|error/i.test(String(now.composeLabel ?? '')) || /fail|error/i.test(String(agentState?.status ?? ''));
  if (fleetError && agentFailed) return { text: 'agent failed · fleet unreadable', failing: true };
  if (fleetError) return { text: 'fleet unreadable', failing: true };
  if (agentFailed) return { text: 'agent failed', failing: true };
  if (now.composeWorking) return { text: 'agent working', failing: false };
  if (now.fleetKnown && now.busy + now.jobs > 0) return { text: now.busy + ' busy', failing: false };
  if (started) return { text: started, failing: false };
  if (loading && !now.fleetKnown) return { text: 'fleet loading…', failing: false };
  if (!now.fleetKnown) return { text: now.oldAt ? 'fleet reading old' : 'fleet unknown', failing: false };
  return { text: 'quiet', failing: false };
}

export function StatusControl({ workspace } = {}) {
  const agentState = useAgentState();
  const fleetSrc = useFleet();
  const fleet = fleetSrc.error ? null : fleetSrc.data;
  const now = React.useMemo(() => runningNow(fleet, agentState), [fleet, agentState]);
  const started = useStartedAgents();
  const loading = fleetSrc.loading && (!fleet || fleet.sources?.sm_status?.pending);
  const summary = statusSummary(now, !!fleetSrc.error, agentState, started, loading);
  const sum = fleet?.refreshing?.length ? { ...summary, text: summary.text + ' · refreshing' } : summary;
  const [open, setOpen] = React.useState(false);
  const root = React.useRef(null);
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!root.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        root.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <span ref={root} className="relative shrink-0" data-testid="header-status-root">
      <button
        type="button" aria-haspopup="dialog" aria-expanded={open} data-testid="header-status"
        data-failing={sum.failing ? 'true' : 'false'}
        aria-label={'Status: ' + sum.text + '. Agent and fleet detail'}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 whitespace-nowrap text-[12px]"
        style={sum.failing ? { color: 'hsl(var(--destructive))' } : undefined}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ background: sum.failing ? 'hsl(var(--destructive))' : now.composeWorking || started || (now.fleetKnown && now.busy + now.jobs > 0) ? 'hsl(var(--primary))' : 'hsl(var(--success))' }} />
        <span>Status</span>
        <span data-testid="header-status-summary" className="status-summary">· {sum.text}</span>
      </button>
      {open && (
        <span role="dialog" aria-label="Agent and fleet status" data-testid="header-status-panel"
          className="absolute right-0 top-full z-50 mt-1 block w-72 max-w-[calc(100vw-1rem)] rounded-md border border-border bg-popover p-3 text-popover-foreground shadow-md max-sm:fixed max-sm:inset-x-2 max-sm:top-16 max-sm:w-auto">
          <AgentStatusPill wrap />
          <StatusReadings key={workspace} fleet={fleetSrc} />
        </span>
      )}
    </span>
  );
}
