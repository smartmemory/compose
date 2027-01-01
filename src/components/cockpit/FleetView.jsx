import ExpandVisual from '../ExpandVisual.jsx';
import FleetWarning from './FleetWarning.jsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DataClientProvider, NavProvider, SeatStrip, OwnerAsks, SessionsPanel, GatePanel, ReadyUnits, VitalsPanel, LedgerTail,
} from '@cadence/ui';
import '@cadence/ui/styles.css';
import { createCadenceDataClient, ownerAsksClient, readyUnitsClient } from '../../lib/clients/cadence.js';
import { useNavigation } from '@/lib/navigation.jsx';
import FleetJobs from './FleetJobs.jsx';
import { fleetSeatClient } from './fleetSeatJobs.jsx';
import StartedJobs from '../StartedJobs.jsx';
import FleetPanels, { FleetSkeleton } from './FleetPanels.jsx';
import { oldFleetAt, readerUp } from './fleetLogic.js';
import { shortStamp } from '../../overview/model.js';
import { useCadenceUiAvailability } from './useCadenceUiAvailable.js';
import { useRoomFocus } from './roomFocus.js';

/**
 * FleetView — the Sessions tab Fleet pane. COMP-UI-LINKS-1 (compose row 311's Fleet slice, D-0019): built from `@cadence/ui` parts
 * (seat strip, owner questions, sessions, jobs, the launch gates with the fleet cap, ready units, disk and spend, the ledger tail),
 * fed by Compose's read-only Cadence DataClient. Every row opens something: a session, job, seat or ask selects it here (the
 * session's jobs, the job highlighted, the ask expanded); a unit, lane or chain opens the Cadence room on it (roomFocus.js).
 * Nothing here answers, resolves or starts anything. The one thing it can do is stop a job this Compose started (StartedJobs, A08-G1).
 *
 * The jobs card is Compose's own (FleetJobs.jsx): Cadence's reading plus each job's start, unit, folder and branch from GET /api/fleet.
 *
 * Without the Cadence package (published npm build, CI) the parts are stubs, so the pane keeps its own cards (`FleetPanels`, fed by
 * GET /api/fleet), which the mobile Status tab and the Process view also render.
 */
const WHAT_ACTS = 'A job started from Compose can be stopped here. For everything else, act in chat.';
const READERS = [['stratum', 'Stratum'], ['sm_status', 'sm_status'], ['cadence', 'Cadence']];
const CADENCE_TARGETS = new Set(['unit', 'lane', 'chain', 'diary', 'live']);

/** The Fleet selection a nav target sets, or null when the target belongs to another room. */
export function fleetSelectionFor(target) {
  switch (target?.kind) {
    case 'session': return { session: target.name };
    case 'job': return { job: target.id };
    case 'seat': return { seat: target.id };
    case 'ask': return { ask: target.id };
    case 'attention': return {};
    default: return null;
  }
}

function LegacyFleet({ fleet }) {
  const { data, error, loading } = fleet ?? {};
  if (loading && !data) {
    return (
      <div className="flex-1 min-h-0 overflow-auto p-3 flex flex-col gap-2" data-testid="fleet-loading">
        <span className="text-xs text-muted-foreground">Loading fleet…</span>
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', alignItems: 'start' }}>
          <FleetSkeleton variant="desktop" />
        </div>
      </div>
    );
  }
  const up = READERS.filter(([n]) => readerUp(data, n));
  return (
    <div className="flex-1 min-h-0 overflow-auto p-3" data-visual="panel">
      <div className="float-right ml-2"><ExpandVisual name="Fleet" /></div>
      <div className="flex flex-col gap-2" data-testid="fleet-view">
        <div className="flex items-center gap-3 text-[10px] text-muted-foreground">
          <span>{WHAT_ACTS}</span>
          <span data-testid="fleet-readers">readers up: {up.map(([, l]) => l).join(', ') || 'none'}</span>
          {data?.refreshing?.length ? <span>Refreshing · last known readings</span> : data?.generated && <span>as of {new Date(data.generated).toLocaleTimeString()}</span>}
          {oldFleetAt(data) && <span data-testid="fleet-old" style={{ color: 'hsl(var(--warning))' }}>The status reading is old: {shortStamp(oldFleetAt(data))}</span>}
          {error && <span style={{ color: 'hsl(var(--warning))' }}>The last reading failed. Compose tries again by itself.</span>}
        </div>
        <StartedJobs />
        <div className="[&>section]:mb-2 [&>section]:break-inside-avoid" style={{ columnWidth: '320px', columnGap: '0.5rem' }} data-testid="fleet-cards">
          <FleetPanels data={data} variant="desktop" />
        </div>
      </div>
    </div>
  );
}

/** The Cadence-fed Fleet. `client` is injectable for tests. */
export function CadenceFleet({ client, focus, fleet }) {
  const dataClient = useMemo(() => fleetSeatClient(client ?? createCadenceDataClient()), [client]);
  const asksClient = useMemo(() => ownerAsksClient(dataClient), [dataClient]);
  const readyClient = useMemo(() => readyUnitsClient(dataClient), [dataClient]);
  const navigation = useNavigation();
  const [compare, setCompare] = useState(false);
  const [sel, setSel] = useState({});
  const openRoom = navigation?.openRoom;
  const toCadence = useCallback((target) => {
    navigation?.rememberRoom?.('fleet', { kind: 'return', sel, compare });
    openRoom?.('cadence', target);
  }, [navigation, openRoom, sel, compare]);
  const onOpenUnit = useCallback(({ lane, id }) => toCadence({ kind: 'unit', id, lane }), [toCadence]);
  const nav = useMemo(() => ({
    open: (target) => {
      const next = fleetSelectionFor(target);
      if (next) setSel(next);
      else if (CADENCE_TARGETS.has(target?.kind)) toCadence(target);
    },
  }), [toCadence]);
  useEffect(() => {
    if (!focus || focus.kind === 'warning') return;
    if (focus?.kind === 'return') {
      setCompare(Boolean(focus.compare));
      setSel(focus.sel ?? {});
    } else setSel(fleetSelectionFor(focus) ?? {});
  }, [focus]);
  const capacity = Boolean(sel.seat) || compare;
  const scope = sel.session ? `session ${sel.session}` : sel.job ? `job ${sel.job}` : sel.seat ? `seat ${sel.seat}` : sel.ask ? `question ${sel.ask}` : null;

  return (
    <DataClientProvider client={dataClient}>
      <NavProvider nav={nav}>
        <div className="flex-1 min-h-0 overflow-auto cb-root" data-visual="panel" data-testid="fleet-view" data-fleet-source="cadence">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            <ExpandVisual name="Fleet" />
            <span>{WHAT_ACTS}</span>
            {!sel.seat && <button type="button" className="cb-link" aria-expanded={capacity} onClick={() => setCompare(!compare)}>
              {compare ? 'Hide seat capacity' : 'Compare seat capacity'}
            </button>}
            {scope && (
              <span data-testid="fleet-scope">
                showing {scope} ·{' '}
                <button type="button" className="underline hover:text-foreground focus-visible:outline focus-visible:outline-1" onClick={() => setSel({})}>clear</button>
              </span>
            )}
          </div>
          {capacity && <section aria-label="Seat capacity">
            <SeatStrip selected={sel.seat ?? null} />
            <p className="px-3 py-1 text-xs text-muted-foreground">Ready units still need an available seat and passing launch gates. Quota alone cannot confirm a free slot.</p>
          </section>}
          <div className="px-3 pb-2"><StartedJobs /></div>
          <div className="px-3 pb-3 [&>*]:mb-2 [&>*]:break-inside-avoid" style={{ columnWidth: '360px', columnGap: '0.5rem' }} data-testid="fleet-cards">
            <DataClientProvider client={asksClient}><OwnerAsks selected={sel.ask ?? null} onOpenUnit={onOpenUnit} /></DataClientProvider>
            <SessionsPanel selected={sel.session ?? null} seat={sel.seat ?? null} />
            <FleetJobs selected={sel.job ?? null} session={sel.session ?? null} seat={sel.seat ?? null} fleet={fleet} onClear={() => setSel({})} />
            <GatePanel />
            <DataClientProvider client={readyClient}><ReadyUnits onOpenUnit={onOpenUnit} /></DataClientProvider>
            <VitalsPanel onOpenUnit={onOpenUnit} />
            <LedgerTail onOpenUnit={onOpenUnit} />
          </div>
        </div>
      </NavProvider>
    </DataClientProvider>
  );
}

export default function FleetView({ fleet, client }) {
  const cadence = useCadenceUiAvailability();
  // Until the availability answer arrives (one cached check per page) the cards from GET /api/fleet show, so the pane is never blank.
  const [focus, setFocus] = useState(null);
  useRoomFocus('fleet', setFocus);
  return <>
    {focus?.kind === 'warning' && <FleetWarning warning={focus} fleet={fleet} close={() => setFocus(null)} />}
    {client || cadence === 'yes' ? <CadenceFleet client={client} focus={focus} fleet={fleet} /> : <LegacyFleet fleet={fleet} />}
  </>;
}
