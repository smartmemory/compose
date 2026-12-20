import ExpandVisual from '../../ExpandVisual.jsx';
// The project overview, group subgraphs and individual paths use the same snapshot and direction.
import React, { useMemo } from 'react';
import { Search, ChevronRight, ArrowLeft } from 'lucide-react';
import { network, subgraph, layout, focusGraph } from './network.js';
import { focusAddress } from './navigation.js';
import { match, label } from './model.js';
import { NetworkCanvas } from './NetworkCanvas.jsx';
import { Portfolio } from './Portfolio.jsx';
import { Feature } from './Feature.jsx';
import './network.css';

export function ProjectMap(ctx) {
  const { data, index, route, go } = ctx;
  const map = useMemo(
    () =>
      network(
        data.references?.length ? [...data.blocks, { id: '@archive', title: 'Archived prerequisites' }] : data.blocks,
        index,
      ),
    [data, index],
  );
  const center = index.byId.get(route.center);
  const lens = ['needs', 'impact', 'family'].includes(route.lens) ? route.lens : 'direct';
  const cluster = route.cluster || (route.scale === 'features' && route.group);
  const group = map.groups.get(cluster);
  const groups = !center && !cluster && route.scale !== 'features';
  const status = !center && !groups ? route.status || '' : '';
  const statuses = useMemo(() => [...new Set([...index.byId.values()].map((r) => r.status))].sort(), [index]);
  const scope = useMemo(
    () => focusGraph(map, center?.id, lens) ?? subgraph(map, cluster, status),
    [map, cluster, center, lens, status],
  );
  const count = scope.linked.size + scope.isolated.length - scope.external;
  const total = group ? group.members.length : index.byId.size;
  const layered = route.drawing === 'layered';
  const linkedGroups = useMemo(() => [...map.groups.values()].filter((g) => g.external || g.internal), [map]);
  const plot = useMemo(
    () => (groups ? layout(linkedGroups, map.bundles, true) : layout(scope.nodes, scope.links, false, layered)),
    [groups, linkedGroups, map, scope, layered],
  );
  const picked = index.byId.get(route.item);
  const selected = !groups && picked;
  const reset = {
    center: '',
    lens: '',
    source: '',
    dest: '',
    item: '',
    find: '',
    target: '',
    cluster: '',
    scale: '',
  };
  const drill = (id) =>
    go({
      ...reset,
      scale: 'features',
      cluster: id,
      group: id === '@archive' ? '' : id,
      ...(picked && (!id || picked.parent === id) ? { item: picked.id, target: picked.id } : {}),
    });
  function showAll() {
    go({ scale: 'features', group: '', status: '', cluster: '', center: '', lens: '' });
  }
  const choose = (id) => {
    if (groups) return drill(id);
    go({ item: id, find: '', target: id, source: '', dest: '' });
    requestAnimationFrame(() => document.querySelector('.net .rr-inspect')?.focus());
  };
  const reviewRef = React.useRef(null);
  function showReview() {
    reviewRef.current.open = true;
    reviewRef.current.querySelector('summary').focus();
    reviewRef.current.scrollIntoView({ block: 'nearest' });
  }
  function inspectMatch(f) {
    go({ ...reset, scale: 'features', cluster: f.parent,
      group: f.parent === '@archive' ? '' : f.parent,
      status: f.status === status ? status : '', item: f.id, target: f.id });
    requestAnimationFrame(() => document.querySelector('.net .rr-inspect')?.focus());
  }
  const openPair = (edge) => {
    go({ source: edge.from, dest: edge.to, find: '' });
    requestAnimationFrame(() => document.querySelector('.net-pair')?.focus());
  };
  const results = route.find?.trim() ? [...index.byId.values()].filter((f) => match(f, route.find)) : null;
  const matches = results && new Set(results.map((f) => (groups ? f.parent : f.id)));
  const heading =
    (center && 'Focus · ' + center.id) ||
    group?.title ||
    (groups
      ? data.portfolio && !data.enrollment
        ? 'Project dependencies'
        : 'Program dependencies'
      : 'All dependencies');
  const cycles = plot.nodes.filter((n) => n.cycle);
  const conflicts = [...index.byId.values()].filter(
    (f) => (center ? scope.ids.has(f.id) : (!cluster || f.parent === cluster) && (!status || f.status === status))
      && (f.review?.length || f.ambiguous),
  );
  return (
    <div className="net">
      {groups && data.portfolio && !data.enrollment && <Portfolio portfolio={data.portfolio} drill={drill} />}
      <div className="rr-line rr-between net-switch">
        <div className="rr-line">
          <ExpandVisual name="Roadmap" />
          <select aria-label="Explore group" value={group?.id || ''} onChange={(e) => drill(e.target.value)}>
            <option value="">{data.portfolio && !data.enrollment ? 'Explore a project…' : 'Explore a group…'}</option>
            {[...map.groups.values()].map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
          {!groups && !center && (
            <select aria-label="Dependency status" value={status}
              onChange={(e) => go({ status: e.target.value, page: '', source: '', dest: '' })}>
              <option value="">All statuses</option>
              {status && !statuses.includes(status) && <option value={status}>Unavailable status</option>}
              {statuses.map((s) => (
                <option key={s} value={s}>{s === 'PLANNED' ? 'Not started' : label(s)}</option>
              ))}
            </select>
          )}
        </div>
        <label className="rr-search">
          <Search />
          <input
            type="search"
            placeholder="Find an item on the map"
            aria-label="Find an item on the map"
            value={route.find || ''}
            onChange={(e) => go({ find: e.target.value }, true)}
          />
        </label>
      </div>
      {results && (
        <div className="rr-panel net-results">
          <div role="status">
            {results.length} matches across the project {results.length > 15 && '· First 15 shown'}
          </div>
          {results.length > 15 && (
            <button
              onClick={() => go({ tab: 'list', q: route.find, group: '', status: '', item: '', target: '', page: '' })}
            >
              View all matching records
            </button>
          )}
          {results.slice(0, 15).map((f) => (
            <button key={f.id} onClick={() => inspectMatch(f)}>
              <b>{f.id}</b>
              {f.title}
            </button>
          ))}
        </div>
      )}
      {cluster && !group && !center && (
        <p role="status">Group unavailable in this snapshot. <button onClick={showAll}>Show all dependencies</button></p>
      )}
      <div className="rr-line net-summary" role="status">
        <span>
          <b>{count.toLocaleString()}</b>{status && <> of {total.toLocaleString()}</>}{' '}
          {group?.id === '@archive' ? 'archived prerequisites' : (status ? total : count) === 1 ? 'item' : 'items'}
          {!center &&
            !group &&
            !status && !!data.references?.length &&
            ' including ' + data.references.length + ' archived prerequisites'}
        </span>
        {((group && !center) || scope.external > 0) && (
          <span>
            <b>{scope.external}</b> neighboring {scope.external === 1 ? 'item' : 'items'}
          </span>
        )}
        <span>
          <b>{scope.linked.size - scope.external}</b> connected
        </span>
        <span>
          <b>{scope.links.length}</b> mapped {scope.links.length === 1 ? 'link' : 'links'}
        </span>
        {groups && (
          <span>
            <b>{map.bundles.reduce((n, b) => n + b.count, 0)}</b> across{' '}
            {data.portfolio && !data.enrollment ? 'projects' : 'groups'}
          </span>
        )}
        <span className="rr-warn">{scope.missing.length} unresolved</span>
        {!!conflicts.length && <button onClick={showReview}>Review links for {conflicts.length} records</button>}
      </div>
      {status && (
        <p className="rr-key net-filter-info">
          Includes direct neighbors for context. <button onClick={() => go({ status: '', page: '' })}>Clear status</button>
        </p>
      )}
      {group && !center && !status && <GroupCounts rows={group.members} />}
      {groups && data.graph && (
        <details className="rr-key">
          <summary>Link sources and coverage</summary>
          <p>Roadmap entries and typed feature links take precedence. Completed archive entries end a branch.</p>
          {data.graph.unsupported ? (
            <p>Open graph format unavailable.</p>
          ) : (
            <>
              <p>
                {data.graph.added} candidates from {data.graph.source} excluded from paths. {data.graph.ignored}{' '}
                unreadable rows. {data.graph.unmatched.length} pairs outside open scope.
              </p>
              {data.graph.unmatched.map(({ from, to }, i) => (
                <div key={i}>
                  {to} depends on {from}
                </div>
              ))}
            </>
          )}
        </details>
      )}
      {route.center && !center && <p role="status">This focus is unavailable. Showing the containing map.</p>}
      {center && (
        <section className="net-focus rr-line rr-between" aria-label="Focused network">
          <div className="rr-line">
            <b>{center.id}</b>
            {[
              ['direct', 'Neighbors'],
              ['needs', 'Prerequisites'],
              ['impact', 'Downstream'],
              ['family', 'Inside this item'],
            ].map(([id, name]) => (
              <button
                key={id}
                aria-pressed={lens === id}
                onClick={() => go({ lens: id, item: center.id, target: center.id })}
              >
                {name}
              </button>
            ))}
          </div>
          <button onClick={() => go({ center: '', lens: '', item: center.id, target: center.id })}>
            <ArrowLeft />
            Back to {group?.title || 'all dependencies'}
          </button>
        </section>
      )}
      {center && lens === 'family' && <Family key={center.id} {...{ index, center, choose, go, selected }} />}
      {selected && !(center?.id === selected.id && lens === 'family') && !scope.linked.has(selected.id) && (
        <p className="rr-key">
          {status && selected.status !== status ? 'Selected item ' + selected.id + ' is outside the status filter.'
            : 'No mapped link to ' + selected.id + ' in this view.'}{' '}
          <button onClick={showAll}>
            Show whole network
          </button>
        </p>
      )}
      {group && !center && (
        <button onClick={() => go({ ...reset, scale: 'overview' })}>
          <ArrowLeft />
          {data.portfolio && !data.enrollment ? 'Whole portfolio' : 'Whole program'}
        </button>
      )}
      <div className={'net-grid ' + (selected ? 'net-detail' : '')}>
        <section className="rr-panel rr-left">
          {plot.nodes.length ? (
            <NetworkCanvas
              key={JSON.stringify([center?.id, lens, cluster, groups, status, layered])}
              toggleLayout={plot.large ? () => go({ drawing: layered ? '' : 'layered' }) : null}
              layered={layered}
              {...{ plot, groups, matches, choose, openPair, heading }}
              selected={groups ? picked?.parent : selected?.id}
            />
          ) : (
            <p className="rr-pad">{heading} · No resolved dependency links in this scope.</p>
          )}
          <div className="rr-line net-legend">
            {groups ? (
              <span>Select a group to explore it or a line to see its links.</span>
            ) : (
              <span>Drag to pan. Use arrow keys to move and Enter to inspect.</span>
            )}
            {scope.external > 0 && <span>Dashed border · Outside this scope</span>}
            <span className="net-key">
              <i />
              Complete <i />
              In progress <i />
              Blocked <i />
              Other
            </span>
          </div>
        </section>
        {selected && (
          <div>
            <div className="rr-line rr-between">
              {center?.id !== selected.id && (
                <button
                  className="rr-main"
                  data-rm="focus"
                  onClick={() => go({ center: selected.id, lens: 'direct', target: selected.id, scale: 'features' })}
                >
                  Focus network
                </button>
              )}
              <button onClick={() => go({ item: '', target: '' })}>Close detail</button>
            </div>
            <Feature {...ctx} selected={selected} key={selected.id} />
          </div>
        )}
      </div>
      {!!conflicts.length && (
        <details ref={reviewRef} className="rr-panel rr-pad">
          <summary>{conflicts.length} records needing link review</summary>
          <p>Select an item to inspect its source. Conflicting links do not yield a path estimate.</p>
          {conflicts.map((f) => (
            <button key={f.id} onClick={() => inspectMatch(f)}>
              {f.id}
            </button>
          ))}
        </details>
      )}
      {groups ? (
        <GroupLinks {...{ map, drill, route, openPair, go }} />
      ) : (
        <FeatureLinks {...{ scope, index, choose, cycles, selected }} />
      )}
    </div>
  );
}

function GroupLinks({ map, drill, route, openPair, go }) {
  const { groups, index } = map;
  const pair = map.bundles.find((e) => e.from === route.source && e.to === route.dest);
  const independent = [...groups.values()].filter((g) => !g.external && !g.internal);
  const title = (e) => groups.get(e.to).title + ' → ' + groups.get(e.from).title;
  return (
    <>
      {pair && (
        <section className="rr-panel rr-pad net-pair" tabIndex={-1} aria-label="Between groups">
          <div className="rr-line rr-between">
            <h3>{title(pair)}</h3>
            <button onClick={() => go({ source: '', dest: '' })}>Close</button>
          </div>
          {map.links
            .filter((e) => index.byId.get(e.from).parent === pair.from && index.byId.get(e.to).parent === pair.to)
            .map((e) => (
              <button
                key={JSON.stringify(e)}
                onClick={() => go({ tab: 'graph', target: e.to, item: e.from, rows: '' })}
              >
                {e.to} depends on {e.from}
                <ChevronRight />
              </button>
            ))}
        </section>
      )}
      <details className="rr-panel rr-pad">
        <summary>{map.bundles.length} group connections as rows</summary>
        {map.bundles.map((e) => (
          <button key={JSON.stringify(e)} onClick={() => openPair(e)}>
            {title(e)} · {e.count}
          </button>
        ))}
      </details>
      {!!independent.length && (
        <section className="rr-panel rr-pad">
          <h3>Groups without mapped links · {independent.length}</h3>
          <div className="net-independent">
            {independent.map((g) => (
              <button key={g.id} onClick={() => drill(g.id)}>
                {g.title}
                <b>{g.members.length}</b>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function FeatureLinks({ scope, index, choose, cycles, selected }) {
  return (
    <>
      {!!cycles.length && (
        <div className="rr-panel rr-pad rr-warn">
          Cycle detected ·{' '}
          {cycles.map((f) => (
            <button onClick={() => choose(f.id)} key={f.id}>
              {f.id}
            </button>
          ))}
        </div>
      )}
      <details className="rr-panel rr-pad">
        <summary>{scope.links.length} {scope.links.length === 1 ? 'link' : 'links'} as rows</summary>
        {scope.links.map((e) => (
          <div className="net-link-row" role="group" aria-label={e.to + ' depends on ' + e.from}
            key={JSON.stringify([e.to, e.from])}>
            <Endpoint id={e.to} {...{ index, choose, selected }} />
            <span>depends on</span>
            <Endpoint id={e.from} {...{ index, choose, selected }} />
          </div>
        ))}
      </details>
      <details className="rr-panel rr-pad">
        <summary>{scope.missing.length} unresolved links</summary>
        {scope.missing.map(([id, dep]) => (
          <button key={id + '>' + dep} onClick={() => choose(id)}>
            {id} requires {dep}
          </button>
        ))}
      </details>
      <details className="rr-panel rr-pad" open={!scope.links.length && !!scope.isolated.length}>
        <summary>{scope.isolated.length} items without mapped links</summary>
        <Unlinked key={scope.isolated[0]?.id} {...{ scope, choose }} />
      </details>
    </>
  );
}

function Endpoint({ id, index, choose, selected }) {
  const row = index.byId.get(id);
  return (
    <button aria-pressed={selected?.id === id} onClick={() => choose(id)}>
      <strong>{row.title || id}</strong>
      <small>{id} · {row.status === 'PLANNED' ? 'Not started' : label(row.status)}</small>
    </button>
  );
}

function Unlinked({ scope, choose }) {
  const [limit, set] = React.useState(40);
  return (
    <>
      {scope.isolated.slice(0, limit).map((f) => (
        <button key={f.id} onClick={() => choose(f.id)}>
          {f.id} · {f.title}
        </button>
      ))}
      {limit < scope.isolated.length && <button onClick={() => set(limit + 40)}>Show more</button>}
    </>
  );
}

function GroupCounts({ rows }) {
  const open = rows.filter((f) => ['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'BLOCKED'].includes(f.status));
  const typed = open.filter((f) => f.bug);
  const selected = open.filter((f) => f.commitment === 'active');
  const landed = open.filter((f) => f.landedWork);
  return (
    <details className="rr-key">
      <summary>
        {open.length} open · {selected.length} in active plan · {typed.length} labeled as bugs ·{' '}
        {rows.length - open.length} other statuses
      </summary>
      <p>
        {rows.filter((f) => f.placed_by === 'prefix').length} grouped by naming or section rules. Counts cover this
        group only. Bug labels come from explicit record types. A matching ID in the landed-work register does not close
        an item.
      </p>
      {!!landed.length && <p>{landed.length} open IDs also occur in the landed-work register at import.</p>}
    </details>
  );
}

// Containment is separate from dependency order. Drill one level at a time
// while the canvas keeps the full subtree and its outside links in view.
function Family({ index, center, choose, go, selected }) {
  const [limit, setLimit] = React.useState(24);
  const children = index.children.get(center.id) ?? [];
  return (
    <section className="rr-panel rr-pad net-family" aria-label="Child items">
      <h3>
        Contains · {children.length} direct {children.length === 1 ? 'child' : 'children'}
      </h3>
      {!children.length && <span>No recorded children</span>}
      {children.slice(0, limit).map((id) => {
        const row = index.byId.get(id);
        const count = index.children.get(id)?.length ?? 0;
        return (
          <div className="rr-line rr-between" key={id}>
            <button aria-pressed={selected?.id === id} onClick={() => choose(id)}>
              {row.code ?? id} · {row.title}
            </button>
            {count > 0 && (
              <button onClick={() => go(focusAddress(row, 'family'))}>
                {count} child items <ChevronRight />
              </button>
            )}
          </div>
        );
      })}
      {children.length > limit && <button onClick={() => setLimit(limit + 24)}>Show more</button>}
    </section>
  );
}
