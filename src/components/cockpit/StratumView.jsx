import ExpandVisual from '../ExpandVisual.jsx';
import { Activity, useCallback, useEffect, useMemo, useState } from 'react';
import * as StratumUi from '@smartmemory/stratum-ui';
import '@smartmemory/stratum-ui/styles.css';
import './stratum-room.css';
import { createStratumDataClient } from '../../lib/clients/stratum.js';
import { otherProjects, projectWords, withProjects } from '../../lib/clients/stratumProject.js';
import { useNavigation } from '@/lib/navigation.jsx';
import { canOpenEntity, openEntity } from '../shared/EntityLink.jsx';
import PaneSwitcher, { usePaneMemory } from './PaneSwitcher.jsx';
import StratumBuilderPane from './StratumBuilderPane.jsx';
import StratumRunAgain from './StratumRunAgain.jsx';
import StratumRunUnits from './StratumRunUnits.jsx';
import { builderMemory } from './builderMemory.js';
import { keepRuns, readRuns } from './runsMemory.js';
import { useHostScope } from './HostScopeChip.jsx';
import { useRoomFocus } from './roomFocus.js';

const { DataClientProvider, NavProvider, RunsList, RunDetail, GatesInbox } = StratumUi;
// An older Stratum has no comparison: then none is offered.
const RunCompare = 'RunCompare' in StratumUi ? StratumUi.RunCompare : null;
// COMP-COCKPIT-TAB-DEPTH-1 (M2 fallback): Gates stays its own pane. COMP-SUBAPP-STRAT-AUTHOR-1: "New pipeline" is the flow builder.
const PANES = [{ key: 'runs', label: 'Runs' }, { key: 'gates', label: 'Gates' }, { key: 'builder', label: 'New pipeline' }];
// SUBAPP-UI-LINKS-REVIEW-1 L1: the runs filter is always explicit, so Back to the default tab shows the default, not the last one.
export const DEFAULT_RUNS_FILTER = 'recent';

/**
 * Stratum tab (COMPOSE-STRAT-TAB-1): runs list, a run's DAG, the gates inbox and the flow builder from `@smartmemory/stratum-ui`,
 * fed by Compose's DataClient. The screens never fetch and never route: navigation is this component's state, the same seam the
 * standalone shell fills with hash routes. `client` is injectable for tests. COMP-SUBAPP-HOST-1: `host` goes into the provider,
 * so the runs list narrows to the selected feature; the chip clears that for this tab.
 *
 * COMP-UI-LINKS-1: every link the screens draw lands somewhere. A feature chip opens the Compose feature (Tree selection and item
 * detail) when Compose has it, else stays text (`has`). "Open gates" opens the Compose gate for that flow step when Compose holds
 * one, else Stratum's Gates pane filtered to the run. A flow name or the drawer's "builder" opens the run's own spec in the builder
 * at that step. The selected step lives here and `onSelectStep` sets it in the same call (RunDetail's stepId contract, review L2).
 */
function StratumRoom({ client, host }) {
  // A05-F3: Stratum lists the runs and gates of every project; each names its own, and one of another project says so.
  const [gates, setGates] = useState([]);
  const chosen = host?.workspace;
  const dataClient = useMemo(() => withProjects(client ?? createStratumDataClient(), { id: chosen?.id, root: chosen?.root }, setGates), [client, chosen?.id, chosen?.root]);
  const navigation = useNavigation();
  const scoped = useHostScope(host, 'stratum');
  const [tab, setTab] = usePaneMemory('stratum', 'runs', PANES.map((p) => p.key));
  const [kept] = useState(() => readRuns(chosen?.id)); // what this browser tab showed before a reload
  const [run, setRun] = useState(kept.run);
  const [filter, setFilter] = useState(kept.filter ?? DEFAULT_RUNS_FILTER);
  const [query, setQuery] = useState(kept.query); // an older Stratum keeps its search text itself and ignores these
  useEffect(() => keepRuns(chosen?.id, { filter, query, run }), [chosen?.id, filter, query, run]);
  const [gateTarget, setGateTarget] = useState(null);
  const [builderKept] = useState(() => builderMemory(chosen?.id)); // N7: what the builder had open, while it is off screen
  const [builderRun, setBuilderRun] = useState(null); // {runId, stepId, at}: a run spec the builder opens

  const openRun = useCallback((id, stepId) => { setTab('runs'); setRun({ id, stepId: stepId ?? null }); }, [setTab]);
  // Two runs beside each other: `against` is the other run. It goes when a run, a pane or a room is opened.
  const compare = useCallback((id, against) => setRun({ id, stepId: null, against }), []);
  const runActions = useCallback((shown) => (
    <>
      {typeof dataClient.builds === 'function' && <StratumRunAgain key={shown.id} run={shown} builds={dataClient.builds} chosen={chosen} />}
      <StratumRunUnits run={shown} stepId={run.stepId} />
    </>
  ), [dataClient, chosen, run.stepId]);
  const openPane = useCallback((name) => { setRun({ id: null, stepId: null }); setGateTarget(null); setTab(name); }, [setTab]);
  const openGates = useCallback((runId, stepId) => {
    if (runId && stepId && navigation?.openFlowGate?.(runId, stepId)) return;
    setRun({ id: null, stepId: null });
    setGateTarget(runId ? { runId, stepId } : null);
    setTab('gates');
  }, [navigation, setTab]);
  const openFlow = useCallback((runId, stepId) => {
    setRun({ id: null, stepId: null });
    setBuilderRun({ runId, stepId: stepId ?? null, at: Date.now() });
    setTab('builder');
  }, [setTab]);
  const openRuns = useCallback((f) => { openPane('runs'); setFilter(f ?? DEFAULT_RUNS_FILTER); }, [openPane]);

  const open = useCallback((target) => {
    switch (target?.kind) {
      case 'run': return openRun(target.id, target.stepId);
      case 'step': return target.runId ? openRun(target.runId, target.stepId) : setRun((r) => ({ ...r, stepId: target.stepId }));
      case 'flow': return target.runId ? openFlow(target.runId, target.stepId) : openPane('builder');
      case 'feature': return navigation?.openFeature?.(target.code);
      case 'gates': return openGates(target.runId, target.stepId);
      case 'runs': return openRuns(target.filter);
      case 'builder': return openPane('builder');
      default: return undefined;
    }
  }, [openRun, openFlow, openPane, openGates, openRuns, navigation]);
  const has = useCallback((target) => (target?.kind === 'feature' ? !!navigation?.canNavigate?.('feature', target.code) : true), [navigation]);
  // A14-F2: a document a step names opens in the shell's reader, when the run is of the project that is open.
  const document = useCallback((path, runId) => (dataClient.documentsHere(runId) && canOpenEntity(navigation, 'file', path)
    ? () => openEntity(navigation, 'file', path) : null), [dataClient, navigation]);
  const nav = useMemo(() => ({ open, has, document }), [open, has, document]);
  const shownGates = gates.filter((g) => !gateTarget?.runId || g.runId === gateTarget.runId);
  const foreign = otherProjects(shownGates.filter((g) => !g.stopped), chosen);
  // A07-X13: nobody waits for these any more; each reason once, with the runs it is about.
  const stopped = Object.entries(Object.groupBy(shownGates.filter((g) => g.stopped), (g) => g.stopped));
  useRoomFocus('stratum', open);

  return (
    <DataClientProvider client={dataClient} host={scoped.host}>
      <NavProvider nav={nav}>
        <div className="h-full flex flex-col min-h-0" data-visual="panel" data-testid="stratum-view">
          <PaneSwitcher panes={PANES} active={tab} onChange={openPane} label="Stratum panes" trailing={<>{tab === 'runs' && !run.id ? scoped.chip : null}<ExpandVisual name="Stratum" />
          </>} />
          <div className="flex-1 min-h-0 overflow-auto">
            {/* Keep the package's search text when inspecting a run. Hidden lists stop polling. */}
            {tab === 'runs' && (
              <Activity mode={run.id ? 'hidden' : 'visible'}>
                <RunsList
                  onOpenRun={openRun}
                  onOpenFlow={(runId) => openFlow(runId)}
                  onOpenGates={(runId) => openGates(runId)}
                  onOpenBuilder={() => openPane('builder')}
                  filter={filter}
                  onFilterChange={setFilter}
                  query={query}
                  onQueryChange={setQuery}
                />
              </Activity>
            )}
            {run.id && run.against && RunCompare && (
              <RunCompare
                key={`${run.id} ${run.against}`}
                runId={run.id}
                otherId={run.against}
                stepId={run.stepId}
                onSelectStep={(stepId) => setRun((r) => ({ ...r, stepId }))}
                onOpenRun={openRun}
              />
            )}
            {run.id && !(run.against && RunCompare) && (
              <RunDetail
                runId={run.id}
                stepId={run.stepId}
                onSelectStep={(stepId) => setRun((r) => ({ ...r, stepId }))}
                onBack={() => openPane('runs')}
                onOpenRuns={() => openPane('runs')}
                onOpenGates={openGates}
                onOpenFlow={openFlow}
                onCompare={RunCompare ? compare : undefined}
                actions={runActions}
              />
            )}
            {!run.id && tab === 'gates' && gateTarget?.stepId && (
              <p role="status" data-testid="gate-scope" className="px-3 py-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                No unique current Compose approval for <strong>{gateTarget.stepId}</strong>. Showing gates for run <code>{gateTarget.runId}</code>.
              </p>
            )}
            {!run.id && tab === 'gates' && foreign.length > 0 && (
              <p role="status" data-testid="gates-other-project" className="px-3 py-2 text-sm text-foreground [overflow-wrap:anywhere]">
                Gates of another project are listed here too: <strong>{foreign.join(', ')}</strong>. Deciding one decides for that project, not for the one you have open.
              </p>
            )}
            {!run.id && tab === 'gates' && stopped.length > 0 && (
              <div role="status" data-testid="gates-stopped" className="px-3 py-2 text-sm text-foreground [overflow-wrap:anywhere]">
                {stopped.map(([why, rows]) => (
                  <p key={why}><strong>{[...new Set(rows.map((g) => `${g.flowName ?? 'A run'} · ${projectWords(g.project, chosen)}`))].join(', ')}</strong>: {why}</p>
                ))}
              </div>
            )}
            {!run.id && tab === 'gates' && (
              <GatesInbox runId={gateTarget?.runId} onOpenRun={openRun} onOpenFlow={(runId) => openFlow(runId)} onOpenRuns={() => openRuns()} onOpenGates={openGates} />
            )}
            {!run.id && tab === 'builder' && <StratumBuilderPane client={dataClient} openRun={builderRun} memory={builderKept} />}
          </div>
        </div>
      </NavProvider>
    </DataClientProvider>
  );
}

// COMP-SUBAPP-HOST-WORKSPACE-1: ONE re-scope mechanism for all three rooms: the whole room is keyed on the host's workspace id, so a
// switch remounts it (its data provider, client and panes start fresh and the first read goes to the new workspace; nothing of the old
// one survives in state). No package change. Stratum: the run reads are not shown to be workspace-scoped on the server (unverified), so the room re-reads without claiming a filter.
export default function StratumView(props) {
  return <StratumRoom key={props.host?.workspace?.id ?? ''} {...props} />;
}
