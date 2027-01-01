import { Records, Filters } from './Records.jsx';
import { filterRecords } from './records.js';
import ExpandVisual from '../../ExpandVisual.jsx';
import { Grooming } from './Grooming.jsx';
import { WorkViews } from './WorkViews.jsx';
import { ActivityView, PortfolioView } from './Activity.jsx';
import { atWork, useActivity } from './observations.js';
import { Activity, Boxes, FileText, GitBranch, ListChecks } from 'lucide-react';
import { DraftsWithoutPlan, ResearchDrafts } from './ResearchDrafts.jsx';
import { FilingRecovery } from './FilingRecovery.jsx';
import { isRemoteMode } from '../../../lib/wsUrl.js';
import { ExportRelationships } from './LinkReview.jsx';
import { ProjectMap } from './ProjectMap.jsx';
import { readSelection, changeSelection, parallelAddress } from './navigation.js';
import { RoadmapTrail } from './RoadmapTrail.jsx';
import { UnconfirmedCopies } from './UnconfirmedCopies.jsx';
import { BrokenLinks, BrokenRecords } from './BrokenLinks.jsx';
import { ParallelPaths } from './ParallelPaths.jsx';
// COMP-ROOM-ROADMAP · one scoped plan, its dependency paths, evidence and recorded changes.
import React, { useMemo, useRef, useState } from 'react';
import { Compass, History, Layers, List, Network, RefreshCw } from 'lucide-react';
import { stamp, catalog, dependencyPlan, done, saidOf } from './model.js';
import { useRead, useRoute } from './useReader.js';
import { useReaderPlace } from './readerPlace.js';
import { AtWork, Feature, ItemWords, Status } from './Feature.jsx';
import { useVisionStore } from '../../vision/useVisionStore.js';
import { itemCode } from '../../../../lib/item-record.js';
import { itemStatusIn, statusesByCode, withShown } from '../../../../lib/shown-status.js';
import { itemStatusWord } from '../../../lib/statusWord.js';
import { Paths, Target } from './Paths.jsx';
import { Changes } from './Changes.jsx';
import { useHistoryPages } from './historySources.js';
import { readOwnerPlan } from './ownerPlan.js';
import { OwnerReview } from './OwnerReview.jsx';
import './reader.css';

export default function RoadmapReader({ workspace, classic, entry, onRoadmapSwitch, selection, onPick }) {
  const [reload, setReload] = useState(0);
  const [reference, keepReference] = useState(null);
  const { data, error, none, recovery } = useRead(workspace, '?load=' + reload);
  const [recovered, report] = useState(null);
  const refresh = () => setReload((n) => n + 1);
  if (!data)
    return (
      <section className="rr">
        <div className="rr-panel rr-pad" role="status">
          {none || error || (workspace ? 'Reading roadmap records…' : 'Waiting for a workspace…')}
          {recovery && recovery.workspace === workspace && !isRemoteMode() &&
            <FilingRecovery key={recovery.checksum} {...{ recovery, workspace }} done={answer => { report(answer); refresh(); }} />}
          {error && <button onClick={refresh}>Retry</button>} {classic}
          {(none || error) && workspace && !isRemoteMode() && <DraftsWithoutPlan {...{ workspace, refresh }} />}
        </div>
      </section>
    );
  return <>
    {recovered && recovered.workspace === workspace && <div className="rr rr-pad" role="status">
      {recovered.outcome === 'kept' ? 'Filing kept for ' + recovered.project + '. The original receipt is in History.'
        : 'Partial filing undone for ' + recovered.project + '. Review the remaining work before filing again.'}
      {' '}<button type="button" onClick={() => report(null)}>Dismiss</button>
    </div>}
    <Reader key={data.cut} {...{ workspace, data, refresh, reference, keepReference, classic, entry, onRoadmapSwitch, selection, onPick }} />
  </>;
}

const tabs = [
  ['overview', Compass, 'Overview'],
  ['dependencies', Network, 'Dependencies'],
  ['lanes', GitBranch, 'Parallel paths'],
  ['map', Layers, 'Program'],
  ['list', List, 'Records'],
  ['grooming', ListChecks, 'Grooming'],
  ['history', History, 'History'],
  ['portfolio', Boxes, 'Portfolio'],
  ['activity', Activity, 'Current activity'],
  ['work', Layers, 'Work'],
  ['drafts', FileText, 'Research drafts'],
];
// A paired phone has no research routes (server/research.js).
const shownTabs = () => (isRemoteMode() ? tabs.filter(([id]) => id !== 'drafts') : tabs);

/** The server said the words when it was asked, the items here change while the page is open. One without an item here keeps its word. */
function followItems(answer, items) {
  if (!items) return answer;
  const itemStatus = itemStatusIn(statusesByCode(items), answer.project);
  const features = withShown(answer.features, (row) => itemStatus(row) ?? row.shown?.toLowerCase());
  return features === answer.features ? answer : { ...answer, features };
}

function Reader({ workspace, data: answer, refresh, reference, keepReference, classic, entry, onRoadmapSwitch, selection, onPick }) {
  const root = useRef(null);
  const [tools, setTools] = useState(false);
  const [address, writeRoute] = useRoute(workspace, root, entry);
  const items = useVisionStore((s) => (s.snapshotWorkspace === workspace ? s.items : null));
  const data = useMemo(() => followItems(answer, items), [answer, items]);
  const index = useMemo(() => catalog([...data.features, ...(data.references ?? [])]), [data]);
  const route = readSelection(address, index);
  const batch = useMemo(() => address.batch && readOwnerPlan(address.batch, data), [address.batch, data]);
  route.ownerIds = batch?.ids;
  const reviewing = (route.tab === 'work' && route.selection === 'shortlist') ||
    (route.tab === 'lanes' && route.cohort === 'shortlist');
  function go(changes, replace) {
    const next = changeSelection(route, changes, index, data.project);
    writeRoute(next, replace);
  }
  usePickedRecord({ route, go, index, selection, onPick });
  const tab = ['graph', 'map', 'list', 'history', 'portfolio', 'activity', 'work', 'lanes', 'grooming', ...(isRemoteMode() ? [] : ['drafts'])].includes(
    route.tab,
  )
    ? route.tab
    : 'network';
  const mode = route.scale === 'features' || route.cluster ? 'dependencies' : 'overview';
  const activeTab = tab === 'graph' ? 'dependencies' : tab === 'network' ? mode : tab;
  useReaderPlace(entry, activeTab, tabs.find(([id]) => id === activeTab)?.[2], navigate);
  const rows = useMemo(
    () => filterRecords(data.features, route),
    [data, route.group, route.status, route.recordType, route.q],
  );
  const initial = useMemo(() => suggested(rows, index), [rows, index]);
  const target = route.target ? index.byId.get(route.target) : route.item ? index.byId.get(route.item) : initial;
  const graph = useMemo(() => target && dependencyPlan(index, target.id), [index, target]);
  const selected = route.item ? index.byId.get(route.item) : tab === 'graph' ? target : rows[0];
  const report = useHistoryPages(workspace, data, route, tab === 'history');
  const observations = useActivity(data, tab !== 'history');
  const working = useMemo(() => atWork(observations), [observations.last, observations.status]);
  const itemWords = useMemo(() => new Map((items ?? []).flatMap((item) => {
    const row = itemCode(item) && index.resolve(itemCode(item));
    return row ? [[row.id, itemStatusWord(item.status)]] : [];
  })), [items, index]);
  const ctx = {
    reference: reference?.workspace === workspace ? reference : null,
    keepReference,
    onRoadmapSwitch,
    refresh,
    observations,
    workspace,
    data,
    route,
    go,
    index,
    rows,
    tab,
    target,
    graph,
    selected,
    report,
  };
  function navigate(id) {
    setTools(false);
    const item = route.item;
    if (id === tab && id !== 'network') return;
    if (id === 'lanes') {
      if (tab === 'grooming' && route.picks) return go(parallelAddress('', '', route.project, 'picked'));
      if (tab === 'work' && route.selection === 'target') return go(parallelAddress(route.target, '', route.project));
      if (tab === 'work' && route.selection === 'shortlist')
        return go(parallelAddress('', '', route.project, 'shortlist'));
      if (tab === 'work' && route.mode === 'plan' && ['active', 'backlog', 'picked'].includes(route.selection))
        return go(parallelAddress('', '', route.project, route.selection));
      const cluster = tab === 'network' ? route.cluster : tab === 'map' || tab === 'list' ? route.group : '';
      return go(parallelAddress(item, cluster, ['work', 'activity', 'portfolio'].includes(tab) ? route.project : ''));
    }
    if (id === 'overview' || id === 'dependencies')
      return go({
        tab: 'network',
        item,
        find: '',
        scale: id === 'overview' ? 'overview' : 'features',
        cluster: '',
        center: '',
        lens: '',
        source: '',
        dest: '',
        target: '',
      });
    go({
      tab: id,
      target: route.target,
      item,
      feature: id === 'history' ? item : '',
      ...(id === 'history' ? { group: '', compare: '', since: '', until: '', old: '', recent: '', plan: '', member: '' } : {}),
      event: '',
    });
  }
  return (
    <AtWork.Provider value={working}>
    <ItemWords.Provider value={itemWords}>
    <section data-visual="panel" className="rr" ref={root} aria-label="Roadmap reader">
      <div className="rr-mobile-head">
        <select aria-label="Roadmap view" value={activeTab} onChange={(e) => navigate(e.target.value)}>
          {shownTabs().map(([id, , title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <button aria-expanded={tools} onClick={() => setTools(!tools)}>
          Tools
        </button>
      </div>
      <div className="rr-line rr-between rr-meta" data-visible={tools}>
        <span>
          <strong>{data.portfolio ? 'Portfolio · ' + data.workspace : data.project}</strong> · Workspace snapshot ·{' '}
          <time dateTime={data.at}>{stamp(data.at)}</time> ·{' '}
          <code title={data.revision}>{data.revision.slice(0, 9)}</code>
        </span>
        <div className="rr-line">
          {tab !== 'network' && <ExpandVisual name="Roadmap" />}
          <ExportRelationships workspace={workspace} data={data} />
          {classic}
          <button onClick={refresh}>
            <RefreshCw />
            Reload
          </button>
        </div>
      </div>

      <nav className="rr-line rr-tabs" aria-label="Plan views">
        {shownTabs().map(([id, Icon, title]) => (
          <button
            key={id}
            data-rm={id}
            aria-current={id === activeTab ? 'page' : undefined}
            onClick={() => navigate(id)}
          >
            <Icon />
            {title}
          </button>
        ))}
      </nav>
      <RoadmapTrail {...ctx} />
      <UnconfirmedCopies index={index} />
      <BrokenRecords index={index} go={go} />
      <BrokenLinks {...{ index, go, workspace, refresh }} />
      {tab === 'graph' && <button onClick={() => navigate('dependencies')}>‹ Full dependency map</button>}
      {tab === 'graph' && target && <Target {...ctx} />}
      {/* History answers itself what it knows of a removed or unknown item, from the recorded changes. */}
      {route.item && !index.byId.has(route.item) && (tab !== 'history' || index.ambiguous.has(route.item)) && (
        <p role="alert">
          {index.ambiguous.has(route.item) ? (
            <>
              {route.item} matches multiple records.{' '}
              <button
                onClick={() =>
                  go({ tab: 'list', item: '', target: '', q: route.item, status: '', group: '', page: '' })
                }
              >
                Choose a project
              </button>
            </>
          ) : (
            <>Feature {route.item} is unavailable in this snapshot.</>
          )}
        </p>
      )}
      {reviewing && <OwnerReview {...ctx} batch={batch} />}
      {reviewing && !batch?.ids ? null : tab === 'grooming' ? (
        <Grooming {...ctx} />
      ) : tab === 'lanes' ? (
        <ParallelPaths {...ctx} />
      ) : tab === 'drafts' ? (
        <ResearchDrafts {...ctx} />
      ) : tab === 'work' ? (
        <WorkViews {...ctx} />
      ) : tab === 'portfolio' ? (
        <PortfolioView {...ctx} />
      ) : tab === 'activity' ? (
        <ActivityView {...ctx} />
      ) : tab === 'network' ? (
        <ProjectMap {...ctx} />
      ) : tab === 'history' ? (
        <Changes {...ctx} />
      ) : (
        <Plan {...ctx} />
      )}
    </section>
    </ItemWords.Provider>
    </AtWork.Provider>
  );
}

/**
 * One pick for the shell and this reader (A13 E-11). Every way to pick a record here ends in `route.item`, so it is reported
 * from this one place; a pick or a clear made elsewhere is taken over. On arrival a record named by the address wins.
 */
function usePickedRecord({ route, go, index, selection, onPick }) {
  const picked = index.byId.has(route.item) ? route.item : '';
  const told = (index.byId.get(selection?.id) ?? (selection?.code ? index.resolve(selection.code) : null))?.id ?? '';
  const seen = useRef(null);
  React.useEffect(() => {
    if (!onPick) return;
    const before = seen.current;
    seen.current = { picked, told };
    if (picked === told) return;
    const changedHere = before ? picked !== before.picked : !!picked;
    if (changedHere) onPick(picked ? index.byId.get(picked) : null, (code) => index.resolve(code)?.id === picked);
    else if (before || !route.item) go({ item: told, ...(!told && { feature: '', target: '' }) }, true);
  }, [picked, told]); // eslint-disable-line react-hooks/exhaustive-deps -- the pair is the whole input
}

function suggested(rows, index) {
  return rows.find((f) => f.depends_on.length > 1 && !done(f) && dependencyPlan(index, f.id).steps > 1) || rows[0];
}

function Plan(ctx) {
  const { data, route, go, tab, selected, target, rows } = ctx;
  const showGroups = tab === 'map' && !route.group && !route.q && !route.status && !route.recordType && !route.item;
  const showGraph = tab === 'graph';
  return (
    <>
      {!showGraph && <Filters {...ctx} />}
      {!showGraph && !showGroups && selected && !selected.archived && !rows.includes(selected) && (
        <p className="rr-key">
          Selected item {selected.id} is outside the current filters.{' '}
          <button data-rm="show-selection" onClick={() => go({ q: selected.id, group: '', status: '', page: '' })}>Show in records</button>
        </p>
      )}
      <div className="rr-layout">
        <div className="rr-panel rr-left">
          {showGraph ? (
            target ? (
              <Paths {...ctx} />
            ) : (
              <p className="rr-pad">Choose an item in Records to see its path.</p>
            )
          ) : showGroups ? (
            <Groups {...ctx} />
          ) : (
            <Records {...ctx} />
          )}
        </div>
        {selected && !showGroups ? <Feature {...ctx} key={selected.id} /> : <Coverage {...ctx} />}
      </div>
      {!showGroups && !showGraph && (
        <button onClick={() => go({ group: '', q: '', status: '', tab: 'map', page: '', item: '', target: '' })}>
          All {data.blocks.length} groups
        </button>
      )}
    </>
  );
}

function Groups({ data, go }) {
  return (
    <>
      <div className="rr-line rr-pad rr-between">
        <h2>Program groups</h2>
        <span>{data.blocks.length} groups</span>
      </div>
      <div className="rr-line rr-key">
        <span>Items by status · In progress includes partial</span>
        {['COMPLETE', 'IN_PROGRESS', 'BLOCKED', 'OTHER'].map((s) => (
          <Status key={s} value={s} />
        ))}
      </div>
      {data.blocks.map((b) => {
        const list = data.features.filter((row) => row.parent === b.id);
        const finished = list.filter(done).length;
        const active = list.filter((r) => ['IN_PROGRESS', 'PARTIAL'].includes(saidOf(r))).length;
        const blocked = list.filter((r) => saidOf(r) === 'BLOCKED').length;
        return (
          <button
            className="rr-group"
            data-rm={'group-' + b.id}
            key={b.id}
            onClick={() => go({ group: b.id, item: '', target: '', page: '' })}
          >
            <span>
              <strong>{b.title}</strong>
              <small>
                {finished} complete · {active} in progress · {blocked} blocked
              </small>
            </span>
            <span className="rr-meter" aria-hidden="true">
              {[finished, active, blocked, list.length - finished - active - blocked].map((n, i) => (
                <i key={i} style={{ flex: n }} />
              ))}
            </span>
            <b>{list.length} ›</b>
          </button>
        );
      })}
    </>
  );
}

function Coverage({ data, index, go }) {
  const taskCount = data.tasks.length;
  const conflicts = data.features.filter((f) => f.review?.length || f.ambiguous);
  const unplaced = data.features.filter((f) => f.placed_by === 'unplaced' || f.parent === 'Unplaced');
  return (
    <aside className="rr-panel rr-pad rr-side">
      <h2>Snapshot coverage</h2>
      {data.importSummary?.localEvidenceUnavailable && (
        <p role="status">
          Local import evidence is unavailable. Historical entries and task details may be incomplete.
        </p>
      )}
      {data.importSummary?.sourceChanged && (
        <p role="status">The original roadmap changed after import. Review those edits separately.</p>
      )}
      <strong className="rr-total">{data.features.length.toLocaleString()}</strong> items
      <p>
        {data.enrollment
          ? data.execution.assignments.length.toLocaleString() + ' verified assignments'
          : taskCount.toLocaleString() + ' linked tasks'}{' '}
        · {data.features.filter((f) => f.depends_on.length).length} items with prerequisites
      </p>
      <p>{unplaced.length} items included without a confirmed group.</p>
      <details>
        <summary>Record coverage</summary>
        <p>
          {data.features.filter((f) => f.files['feature.json']).length} matching feature files.{' '}
          {data.preferRecord ? 'Recorded status takes precedence when present.' : 'Roadmap status shown.'}
        </p>
        <p>
          {data.extra.length} feature files outside the roadmap · {data.extra.join(', ') || 'None'}
        </p>
        <p>
          {data.references?.length ?? 0} completed prerequisites from {data.archiveCount ?? 0} archives.{' '}
          {data.archiveUnavailable && 'Archive coverage unavailable.'}
        </p>
        {data.graph && (
          <p>
            {data.graph.unsupported
              ? 'Graph format unsupported.'
              : data.graph.added +
                ' legacy graph candidates · ' +
                data.graph.unmatched.length +
                ' outside open scope · ' +
                data.graph.ignored +
                ' unreadable rows'}
          </p>
        )}
        <p>{conflicts.length} records needing review. Affected paths have no length estimate.</p>
        {conflicts.map((f) => (
          <button key={f.id} onClick={() => go({ tab: 'graph', target: f.id, item: f.id })}>
            {f.id}
          </button>
        ))}
      </details>
      <details>
        <summary>{data.skipped.length} excluded source entries</summary>
        {data.skipped.map((s, i) => (
          <p key={i}>
            {s.line && 'Line ' + s.line + ' · '}
            {s.id} {s.reason} {s.text}
          </p>
        ))}
      </details>
      <details>
        <summary>{index.unresolved.length} unresolved links</summary>
        {index.unresolved.map(([id, to]) => (
          <button key={id + '>' + to} onClick={() => go({ item: id, target: id, tab: 'graph' })}>
            {id} requires {to}
          </button>
        ))}
      </details>
      <p>Open a group or search across the program to inspect a feature and follow its path.</p>
    </aside>
  );
}
