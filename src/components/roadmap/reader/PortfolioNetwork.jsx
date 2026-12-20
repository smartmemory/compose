import React, { useMemo } from 'react';
import { network, subgraph, focusGraph, layout } from './network.js';
import { workKey } from './shortlist.js';
import { NetworkCanvas } from './NetworkCanvas.jsx';
import { FeatureLinks } from './FeatureLinks.jsx';
import './network.css';

const modes = [
  ['all', 'All roadmaps'],
  ['owner', 'This workspace'],
  ['direct', 'Neighbors'],
  ['needs', 'Prerequisites'],
  ['impact', 'Downstream'],
];

// Use the exact identities and links used for shortlist planning. Membership has no edge here.
export function PortfolioNetwork({ family, graph, open, route, go, current, record }) {
  const map = useMemo(() => network(family.workspaces, graph, row => row.workspace), [family, graph]);
  const mode = route.topology;
  const selected = record && graph.byId.get(workKey(current.id, record.id));
  const owner = current && !current.unavailable ? current.id : '';
  const scope = useMemo(() => {
    if (mode === 'all') return subgraph(map);
    if (mode === 'owner') return owner ? subgraph(map, owner) : null;
    if (!selected || !modes.some(([key]) => key === mode)) return null;
    return focusGraph(map, selected.id, mode);
  }, [map, mode, owner, selected]);
  const layered = route.drawing === 'layered';
  const plot = useMemo(() => scope && layout(scope.nodes, scope.links, false, layered), [scope, layered]);
  const choose = id => {
    const row = graph.byId.get(id);
    open(row.workspace, row.localId);
  };
  const heading = mode === 'all' ? 'Across roadmaps' : mode === 'owner' ? owner : selected?.id;
  const offline = family.workspaces.filter(w => w.unavailable).map(w => w.id);
  const unowned = family.workspaces.reduce((total, w) => total + (w.unclassified?.length || 0), 0);
  const cross = scope?.links.filter(e => graph.byId.get(e.from).workspace !== graph.byId.get(e.to).workspace);
  return (
    <>
      <div className="rr-line" role="group" aria-label="Map scope">
        {modes.map(([key, name]) => (
          <button key={key} aria-pressed={mode === key} data-rm={'portfolio-' + key}
            disabled={key === 'owner' ? !owner : key !== 'all' && !selected} onClick={() => go({ topology: key })}>
            {name}
          </button>
        ))}
      </div>
      <p>Arrows show recorded dependencies. Including a roadmap adds no build requirement.</p>
      {mode === 'direct' && <small>Includes links between immediate neighbors.</small>}
      {!!offline.length && <p className="rr-warn">Unavailable roadmaps omitted · {offline.join(', ')}</p>}
      {!!unowned && <p className="rr-warn">Ownership unresolved · {unowned} records omitted</p>}
      {!scope ? (
        <p role="status">This scope is unavailable. Select a record with a known owner or choose All roadmaps.</p>
      ) : (
        <>
          <div className="rr-line net-summary" role="status">
            <span>{scope.linked.size} connected</span>
            <span>{scope.links.length} mapped links</span>
            <span>{cross.length} across workspaces</span>
            <span>{scope.missing.length} unresolved</span>
          </div>
          {plot.nodes.length > 0 ? (
            <section className="rr-panel rr-left">
              <NetworkCanvas key={JSON.stringify([mode, heading, layered])} {...{ plot, heading, choose, layered }}
                groups={false} selected={selected?.id} zoomToSelection={false}
                toggleLayout={plot.large ? () => go({ drawing: layered ? '' : 'layered' }) : null} />
              <div className="rr-line net-legend">
                <span>Arrow keys move. Enter opens the owning record.</span>
                {!!scope.external && <span>Dashed border · Neighbor from another workspace</span>}
                <span className="net-key"><i />Complete <i />In progress <i />Blocked or check source <i />Other</span>
              </div>
            </section>
          ) : <p>No resolved links in this scope.</p>}
          {!!cross.length && (
            <details className="rr-panel rr-pad">
              <summary>Links across workspaces</summary>
              {cross.map(e => (
                <div className="rr-line" key={JSON.stringify([e.to, e.from])}>
                  <button onClick={() => choose(e.to)}>{e.to}</button>
                  <span>depends on</span>
                  <button onClick={() => choose(e.from)}>{e.from}</button>
                </div>
              ))}
            </details>
          )}
          <FeatureLinks index={graph} cycles={plot.nodes.filter(n => n.cycle)} {...{ scope, choose, selected }} />
        </>
      )}
    </>
  );
}
