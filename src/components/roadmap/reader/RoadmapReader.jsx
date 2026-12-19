import { EvidenceMatches } from './EvidenceMatches.jsx';
import ExpandVisual from '../../ExpandVisual.jsx';
import { Grooming } from './Grooming.jsx';
import { WorkViews } from './WorkViews.jsx';
import { ActivityView, PortfolioView } from './Activity.jsx';
import { useActivity } from './observations.js';
import { Activity, Boxes, GitBranch, ListChecks } from 'lucide-react';
import { ExportRelationships } from './LinkReview.jsx';
import { ProjectMap } from './ProjectMap.jsx';
import { inspect, readSelection, changeSelection, parallelAddress } from './navigation.js';
import { RoadmapTrail } from './RoadmapTrail.jsx';
import { ParallelPaths } from './ParallelPaths.jsx';
// COMP-ROOM-ROADMAP · one scoped plan, its dependency paths, evidence and recorded changes.
import React, { useMemo, useRef, useState } from 'react';
import { Compass, History, Layers, List, Network, RefreshCw, Search } from 'lucide-react';
import { stamp, catalog, dependencyPlan, done, label, match } from './model.js';
import { useRead, useRoute } from './useReader.js';
import { Feature, Status } from './Feature.jsx';
import { Paths, Target } from './Paths.jsx';
import { Changes } from './Changes.jsx';
import { readOwnerPlan } from './ownerPlan.js';
import { OwnerReview } from './OwnerReview.jsx';
import './reader.css';

export default function RoadmapReader({ workspace, classic, entry, onRoadmapSwitch }) {
  const [reload, setReload] = useState(0);
  const { data, error } = useRead(workspace, '?load=' + reload);
  const refresh = () => setReload((n) => n + 1);
  if (!data)
    return (
      <section className="rr">
        <div className="rr-panel rr-pad" role="status">
          {error || (workspace ? 'Reading roadmap records…' : 'Waiting for a workspace…')}
          {error && <button onClick={refresh}>Retry</button>} {classic}
        </div>
      </section>
    );
  return <Reader key={data.cut} {...{ workspace, data, refresh, classic, entry, onRoadmapSwitch }} />;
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
];

function Reader({ workspace, data, refresh, classic, entry, onRoadmapSwitch }) {
  const root = useRef(null);
  const [tools, setTools] = useState(false);
  const [address, writeRoute] = useRoute(workspace, root, entry);
  const index = useMemo(() => catalog([...data.features, ...(data.references ?? [])]), [data]);
  const route = readSelection(address, index);
  const batch = useMemo(() => address.batch && readOwnerPlan(address.batch, data), [address.batch, data]);
  route.ownerIds = batch?.ids;
  const reviewing = (route.tab === 'work' && route.selection === 'shortlist') ||
    (route.tab === 'lanes' && route.cohort === 'shortlist');
  function go(changes, replace) {
    const next = changeSelection(route, changes, index, data.project);
    const dest = changes.tab ?? tab;
    if (next.item && (dest === 'list' || dest === 'map')) {
      const row = index.byId.get(next.item);
      if (row && !row.archived) {
        const filters = { ...route, ...next };
        if (
          (filters.group && filters.group !== row.parent) ||
          (filters.status && filters.status !== row.status) ||
          !match(row, filters.q || '')
        ) {
          Object.assign(next, { group: dest === 'map' ? row.parent : '', status: '', q: '' });
        }
        const { group, status, q } = { ...route, ...next };
        const visible = data.features.filter(
          (f) => (!group || group === f.parent) && (!status || f.status === status) && match(f, q || ''),
        );
        next.page = Math.max(0, Math.floor(visible.indexOf(row) / 40));
      }
    }
    writeRoute(next, replace);
  }
  const tab = ['graph', 'map', 'list', 'history', 'portfolio', 'activity', 'work', 'lanes', 'grooming'].includes(
    route.tab,
  )
    ? route.tab
    : 'network';
  const mode = route.scale === 'features' || route.cluster ? 'dependencies' : 'overview';
  const activeTab = tab === 'graph' ? 'dependencies' : tab === 'network' ? mode : tab;
  const rows = useMemo(
    () =>
      data.features.filter(
        (row) =>
          (!route.group || row.parent === route.group) &&
          (!route.status || row.status === route.status) &&
          match(row, route.q || ''),
      ),
    [data, route.group, route.status, route.q],
  );
  const initial = useMemo(() => suggested(rows, index), [rows, index]);
  const target = route.target ? index.byId.get(route.target) : route.item ? index.byId.get(route.item) : initial;
  const graph = useMemo(() => target && dependencyPlan(index, target.id), [index, target]);
  const selected = route.item ? index.byId.get(route.item) : tab === 'graph' ? target : rows[0];
  const [older, setOlder] = useState([]);
  const [before, setBefore] = useState('');
  const base = useRead(workspace, tab === 'history' ? '/history?cut=' + data.cut : null);
  const continuation = useRead(workspace, before ? '/history?cut=' + data.cut + '&before=' + before : null);
  React.useEffect(() => {
    if (!before || !continuation.data) return;
    setOlder((pages) => [...pages, continuation.data]);
    setBefore('');
  }, [before, continuation.data]);
  const report = useMemo(() => {
    if (!base.data) return base;
    const pages = [base.data, ...older];
    const revisions = pages.flatMap((p, i) => (i === pages.length - 1 ? p.revisions : p.revisions.slice(0, -1)));
    const next = pages.at(-1).next;
    return {
      data: { ...base.data, revisions },
      more: next ? () => setBefore(next) : null,
      loading: !!before,
      error: continuation.error,
    };
  }, [base, older, before, continuation.error]);
  const observations = useActivity(data, ['portfolio', 'activity', 'work'].includes(tab));
  const ctx = {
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
    const row = index.byId.get(item);
    if (id === tab && id !== 'network') return;
    if (id === 'lanes') {
      if (tab === 'grooming' && route.picks) return go(parallelAddress('', '', route.project, 'picked'));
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
      ...(id === 'history' ? { group: '', compare: '', since: '', until: '' } : {}),
      ...(id === 'map' && row ? { group: row.parent, q: '', status: '' } : {}),
      event: '',
    });
  }
  return (
    <section data-visual="panel" className="rr" ref={root} aria-label="Roadmap reader">
      <div className="rr-mobile-head">
        <select aria-label="Roadmap view" value={activeTab} onChange={(e) => navigate(e.target.value)}>
          {tabs.map(([id, , title]) => (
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
        {tabs.map(([id, Icon, title]) => (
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
      {tab === 'graph' && <button onClick={() => navigate('dependencies')}>‹ Full dependency map</button>}
      {tab === 'graph' && target && <Target {...ctx} />}
      {route.item && !index.byId.has(route.item) && (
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
  );
}

function suggested(rows, index) {
  return rows.find((f) => f.depends_on.length > 1 && !done(f) && dependencyPlan(index, f.id).steps > 1) || rows[0];
}

function Plan(ctx) {
  const { data, route, go, tab, selected, target, rows } = ctx;
  const showGroups = tab === 'map' && !route.group && !route.q && !route.status;
  const showGraph = tab === 'graph';
  return (
    <>
      {!showGraph && <Filters {...ctx} />}
      {!showGraph && !showGroups && selected && !selected.archived && !rows.includes(selected) && (
        <p className="rr-key">
          Selected item {selected.id} is outside the current filters.{' '}
          <button onClick={() => go({ q: selected.id, group: '', status: '', page: '' })}>Show in records</button>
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
        <button onClick={() => go({ group: '', q: '', status: '', tab: 'map', page: '' })}>
          All {data.blocks.length} groups
        </button>
      )}
    </>
  );
}

function Filters({ data, route, go, rows }) {
  const filter = (change) => go({ page: '', item: '', target: '', ...change }, true);
  return (
    <div className="rr-line rr-filters">
      <label className="rr-search">
        <Search />
        <input
          type="search"
          aria-label="Search roadmap"
          placeholder="Find an ID, title, task or unit"
          value={route.q || ''}
          onChange={(e) => filter({ q: e.target.value })}
        />
      </label>
      <select aria-label="Program group" value={route.group || ''} onChange={(e) => filter({ group: e.target.value })}>
        <option value="">All groups</option>
        {data.blocks.map((b) => (
          <option key={b.id} value={b.id}>
            {b.title}
          </option>
        ))}
      </select>
      <select aria-label="Item status" value={route.status || ''} onChange={(e) => filter({ status: e.target.value })}>
        <option value="">All statuses</option>
        {[...new Set(data.features.map((f) => f.status))].sort().map((s) => (
          <option key={s} value={s}>
            {s === 'PLANNED' ? 'Not started' : label(s)}
          </option>
        ))}
      </select>
      <span role="status">
        {rows.length.toLocaleString()} of {data.features.length.toLocaleString()} items
      </span>
      {(route.group || route.q || route.status) && (
        <button onClick={() => filter({ group: '', status: '', q: '' })}>Clear</button>
      )}
    </div>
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
        const active = list.filter((r) => ['IN_PROGRESS', 'PARTIAL'].includes(r.status)).length;
        const blocked = list.filter((r) => r.status === 'BLOCKED').length;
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

function Records({ rows, route, go, selected, data, index }) {
  const pages = Math.ceil(rows.length / 40);
  const page = Math.min(pages - 1, Math.max(0, parseInt(route.page, 10) || 0));
  const block = data.blocks.find((b) => b.id === route.group);
  return (
    <>
      {block && (
        <div className="rr-pad">
          <button onClick={() => go({ group: '', tab: 'map', page: '', q: '', status: '' })}>‹ Program</button> /{' '}
          {block.title}
        </div>
      )}
      <EvidenceMatches data={data} index={index} route={route} go={go} hasFeatures={!!rows.length} />
      {!rows.length && !route.q?.trim() && <p className="rr-pad">No matching items. Try clearing the filters.</p>}
      {rows.slice(page * 40, page * 40 + 40).map((row) => (
        <button
          className="rr-record"
          key={row.id}
          data-rm={row.id}
          aria-pressed={row.id === selected?.id}
          onClick={() => inspect(go, row.id)}
        >
          <span>
            <small>{row.id}</small>
            <strong>{row.title}</strong>
          </span>
          <Status value={row.status} />
          <small>{row.depends_on.length} required</small>
        </button>
      ))}
      {pages > 1 && (
        <div className="rr-line rr-pad rr-between">
          <button disabled={!page} onClick={() => go({ page: page - 1, item: rows[(page - 1) * 40].id, target: '' })}>
            Previous
          </button>
          {page + 1} / {pages}
          <button
            disabled={page + 1 >= pages}
            onClick={() => go({ page: page + 1, item: rows[(page + 1) * 40].id, target: '' })}
          >
            Next
          </button>
        </div>
      )}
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
