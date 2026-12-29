// Dagre lays out the selected subgraph. Keyboard-operable HTML cards share coordinates with its SVG edges.
import React, { useMemo, useState } from 'react';
import dagre from '@dagrejs/dagre';
import { Compass, GitFork, List, ListOrdered, Network, Target as Bullseye, Layers, Merge } from 'lucide-react';
import { Status } from './Feature.jsx';
import { ownerSays, saidOf, shownOf } from './model.js';
import { inspect, waveAddress } from './navigation.js';
import { NAMES, sumWords, workSum } from './pathPair.js';

export function Target({ target, graph, go, index, route }) {
  const weighted = route?.measure === 'effort' && graph.effort?.minutes != null;
  const count = index.next.get(target.id).length;
  const sum = route?.measure === 'effort' && sumWords(workSum(index, [target.id]));
  return (
    <div className="rr-panel rr-target">
      <div className="rr-pad">
        <div className="rr-line">
          <Compass />
          Target
          <select
            aria-label="Connected targets"
            value={target.id}
            onChange={(e) => go({ target: e.target.value, item: e.target.value, rows: '' })}
          >
            {[...index.byId.values()]
              .filter((f) => f.id === target.id || f.depends_on.length)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.id} · {f.title}
                </option>
              ))}
          </select>
          <button onClick={() => go({ tab: 'list', group: '', q: '', status: '', page: '', target: '', item: '' })}>
            Find another
          </button>
          <button data-rm="target-waves" onClick={() => go(waveAddress(target.id))}>Preview target waves</button>
        </div>
        <h2>{target.title}</h2>
      </div>
      <div className="rr-metrics">
        <div>
          <small>
            <Network />
            {weighted ? NAMES.effort : NAMES.steps}
          </small>
          <strong>
            {weighted ? graph.effort.minutes + ' min' : graph.steps == null ? 'Unknown' : graph.steps + ' steps'}
          </strong>
          {(weighted ? graph.effort : graph).tied
            ? 'Multiple paths tie'
            : weighted
              ? 'Unfinished work only'
              : 'By dependency order'}
        </div>
        {sum && (
          <div>
            <small>
              <ListOrdered />
              {NAMES.sum}
            </small>
            <strong>{sum.text}</strong>
            {sum.why || 'Unfinished work only'}
          </div>
        )}
        <div>
          <small>
            <GitFork />
            Prerequisites
          </small>
          <strong>{graph.ids.length - 1}</strong>
          {graph.missing.length} unresolved
        </div>
        <div>
          <small>
            <Merge />
            Joins
          </small>
          <strong>{graph.joins}</strong>Multiple inputs
        </div>
        <div>
          <small>
            <Bullseye />
            Downstream
          </small>
          <strong>{count}</strong>Direct dependents
        </div>
      </div>
    </div>
  );
}

export function Paths(ctx) {
  const { route, go, graph } = ctx;
  const large = graph.ids.length > 100;
  const effort = graph.effort;
  const weighted = route.measure === 'effort' && effort?.minutes != null;
  const view = weighted ? { ...ctx, graph: { ...graph, ...effort } } : ctx;
  const rows = route.rows || large;
  return (
    <>
      <div className="rr-line rr-between rr-pad">
        <div>
          <h3>{rows ? 'Path as rows' : 'Dependency graph'}</h3>
          {!rows && <small>A → B means A depends on B</small>}
        </div>
        {!large && (
          <button onClick={() => go({ rows: rows ? '' : 'yes' })}>
            {rows ? <Network /> : <List />}
            {rows ? 'Graph' : 'Path as rows'}
          </button>
        )}
      </div>
      {large && (
        <p className="rr-pad">Showing rows for this large path. Set a prerequisite as target for a smaller graph.</p>
      )}
      {!!graph.conflicts.length && (
        <p className="rr-pad rr-warn">
          Links or identities need review for {graph.conflicts.join(', ')}. The full step count is unknown.
        </p>
      )}
      {!!graph.unavailable?.length && (
        <div role="status" className="rr-pad rr-warn">
          Check these prerequisites before counting remaining steps.
          {graph.unavailable.map(id => {
            const row = ctx.index.byId.get(id);
            return (
              <button key={id} data-rm={'unavailable:' + id} onClick={() => inspect(go, id)}>
                {id} · {row.invalidRecord ? 'Invalid record' : row.status}
              </button>
            );
          })}
        </div>
      )}
      {graph.cycle && (
        <p role="alert" className="rr-pad rr-warn">
          Dependency cycle. The full graph cannot be ordered.
        </p>
      )}
      {!!graph.missing.length && (
        <p className="rr-pad rr-warn">Unresolved prerequisites · {graph.missing.join(', ')}</p>
      )}
      {effort?.minutes != null && graph.steps == null && (
        <p className="rr-pad">Remaining effort stops at completed work. Earlier history is excluded.</p>
      )}
      <div className="rr-line rr-pad">
        <button aria-pressed={!weighted} onClick={() => go({ measure: '' })}>
          Steps
        </button>
        <button aria-pressed={weighted} disabled={effort?.minutes == null} onClick={() => go({ measure: 'effort' })}>
          Remaining effort
        </button>
        {!!effort?.unknown.length && (
          <button
            aria-expanded={route.effortGaps === 'yes'}
            onClick={() => go({ effortGaps: route.effortGaps === 'yes' ? '' : 'yes' })}
          >
            {route.effortGaps === 'yes' ? 'Hide' : 'Review'} {effort.unknown.length} missing or unverified estimates
          </button>
        )}
      </div>
      {route.effortGaps === 'yes' && !!effort?.unknown.length && (
        <section className="pf-gaps" aria-label="Unverified effort">
          <small>Open an item to check its remaining work. Back returns to this path.</small>
          {effort.unknown.map((id) => {
            const row = ctx.index.byId.get(id);
            return (
              <button
                key={id}
                data-rm={'effort:' + id}
                onClick={() =>
                  go(
                    row.archived
                      ? { item: id }
                      : { tab: 'work', mode: 'plan', watch: id, item: id, project: row.project ?? '', wave: '' },
                  )
                }
              >
                <span>
                  {id} · {row.title}
                </span>
                <small>
                  {row.invalidRecord
                    ? 'Check record'
                    : row.planningFactors?.remainingMinutes != null
                      ? saidOf(row)
                      : 'Remaining work unknown'}
                </small>
              </button>
            );
          })}
        </section>
      )}
      {rows ? <Rows {...view} /> : <Plot {...view} />}
      <p className="rr-pad rr-key">
        {!weighted && graph.steps == null
          ? 'The remaining chain is unknown. Recorded links are still shown.'
          : weighted
          ? 'Highlighted chains have the most remaining minutes, assuming independent work runs in parallel. This excludes wait time and calendars.'
          : 'Highlighted chains count unfinished steps.'}{' '}
        Parallel branches show order only.
      </p>
    </>
  );
}

function Rows({ graph, index, go, selected }) {
  return graph.ids.map((id) => {
    const f = index.byId.get(id);
    return (
      <button
        key={id}
        data-rm={id}
        className="rr-record"
        aria-pressed={selected?.id === id}
        onClick={() => inspect(go, id)}
      >
        <span>
          <small>{id}</small>
          <strong>{f.title}</strong>
          <small>Requires {f.depends_on.join(', ') || 'no recorded prerequisites'}</small>
          {f.planningFactors?.remainingMinutes != null && (
            <small>{f.planningFactors.remainingMinutes} min recorded</small>
          )}
        </span>
        <Status value={shownOf(f)} id={f.id} says={ownerSays(f)} />
        {graph.longest.has(id) && <b>Longest</b>}
      </button>
    );
  });
}

function layout(graph, index) {
  const g = new dagre.graphlib.Graph().setGraph({
    rankdir: 'LR',
    nodesep: 24,
    ranksep: 66,
    marginx: 20,
    marginy: 28,
  });
  const ids = new Map(graph.ids.map((id, i) => [id, String(i)]));
  for (const key of ids.values()) g.setNode(key, { width: 200, height: 108 });
  for (const [id, key] of ids)
    for (const parent of index.byId.get(id).depends_on) {
      if (ids.has(parent)) g.setEdge(ids.get(parent), key, {});
    }
  dagre.layout(g);
  const nodes = [...ids].map(([id, key]) => ({ id, ...g.node(key) }));
  const edges = g.edges().map((edge) => ({
    id: nodes[+edge.v].id + '>' + nodes[+edge.w].id,
    points: g
      .edge(edge)
      .points.map((p) => [p.x, p.y].join(','))
      .join(' '),
  }));
  return { ...g.graph(), nodes, edges };
}

function Plot({ graph, index, go, selected }) {
  const { width, height, nodes, edges } = useMemo(() => layout(graph, index), [graph, index]);
  const [zoom, setZoom] = useState(1);
  const viewport = React.useRef(null);
  const fit = () => setZoom(Math.min(1, viewport.current.clientWidth / width, 540 / height));
  return (
    <>
      <div className="rr-line rr-zoom">
        <button aria-label="Zoom out" onClick={() => setZoom(Math.max(0.2, zoom - 0.15))}>
          −
        </button>
        <button onClick={fit}>Fit</button>
        <button aria-label="Zoom in" onClick={() => setZoom(Math.min(2, zoom + 0.15))}>
          +
        </button>
        <button aria-label="Reset zoom" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <span>
          <Layers /> {nodes.length} features
        </span>
      </div>
      <div className="rr-viewport" ref={viewport} tabIndex={0} aria-label="Dependency paths">
        <div style={{ width: width * zoom, height: height * zoom, margin: 'auto', overflow: 'clip' }}>
          <div
            style={{ width, height, position: 'relative', transformOrigin: '0 0', transform: 'scale(' + zoom + ')' }}
          >
            {[...new Set(nodes.map((n) => n.x))]
              .sort((a, b) => a - b)
              .map((x, i, cols) => (
                <small className="rr-stage" key={x} style={{ left: x - 100 }}>
                  {graph.cycle ? '' : i === cols.length - 1 ? 'Target' : 'Stage ' + (i + 1)}
                </small>
              ))}
            <svg width={width} height={height} aria-hidden="true">
              <defs>
                <marker
                  id="rrArrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0L10 5L0 10Z" fill="var(--link)" />
                </marker>
              </defs>
              {edges.map((e) => (
                <polyline
                  key={e.id}
                  points={e.points}
                  className={graph.edges.has(e.id) ? 'rr-long' : ''}
                  markerStart="url(#rrArrow)"
                />
              ))}
            </svg>
            {nodes.map((n) => (
              <button
                key={n.id}
                className={'rr-node ' + (graph.longest.has(n.id) ? 'rr-long' : '')}
                aria-pressed={n.id === selected?.id}
                style={{ left: n.x - 100, top: n.y - 54 }}
                data-rm={n.id}
                title={n.id + ' · ' + index.byId.get(n.id).title}
                onClick={() => inspect(go, n.id)}
              >
                <small>{n.id}</small>
                <strong>{index.byId.get(n.id).title}</strong>
                <Status value={shownOf(index.byId.get(n.id))} id={n.id} says={ownerSays(index.byId.get(n.id))} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
