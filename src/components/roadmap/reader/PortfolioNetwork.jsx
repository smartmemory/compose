import React, { useMemo, useState } from 'react';
import { ArrowLeft, Maximize2, X } from 'lucide-react';
import { network, subgraph, focusGraph, layout } from './network.js';
import { workKey } from './shortlist.js';
import { graphStatus } from './model.js';
import { NetworkCanvas } from './NetworkCanvas.jsx';
import { FeatureLinks } from './FeatureLinks.jsx';
import { MOST_MAPS, addMap, backInMap, readMaps, stepMap, writeMaps } from './mapCards.js';
import './network.css';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const modes = [
  ['all', 'All roadmaps'],
  ['owner', 'This workspace'],
  ['direct', 'Neighbors'],
  ['needs', 'Prerequisites'],
  ['impact', 'Downstream'],
];

const focusMap = (n) => requestAnimationFrame(() => {
  const el = document.querySelector('[data-map="' + n + '"]');
  el?.focus({ preventScroll: true });
  el?.scrollIntoView({ block: 'nearest' });
});

// Use the exact identities and links used for shortlist planning. Membership has no edge here.
// One map follows the open record. With several, each keeps its own item and scope in the address.
export function PortfolioNetwork({ family, graph, open, route, go, current, record }) {
  const map = useMemo(() => network(family.workspaces, graph, row => row.workspace), [family, graph]);
  const [solo, setSolo] = useState(0);
  const held = useMemo(() => readMaps(route.maps), [route.maps]);
  const selected = record && graph.byId.get(workKey(current.id, record.id));
  const several = held.length > 1;
  const cards = several ? held : [{
    n: 1, from: 0, mode: route.topology, id: selected?.id ?? '', layered: route.drawing === 'layered', trail: [],
    owner: current && !current.unavailable ? current.id : '',
  }];
  const offline = family.workspaces.filter(w => w.unavailable).map(w => w.id);
  const unowned = family.workspaces.reduce((total, w) => total + (w.unclassified?.length || 0), 0);
  const save = (next, replace) => go({ maps: writeMaps(next) }, replace);
  const openRecord = id => {
    const row = graph.byId.get(id);
    open(row.workspace, row.localId);
  };

  function actions(card) {
    const { n } = card;
    const beside = {
      full: cards.length >= MOST_MAPS,
      add: (id) => {
        const next = addMap(cards, n, { id, owner: graph.byId.get(id).workspace });
        setSolo(0);
        save(next);
        focusMap(Math.max(...next.map(c => c.n)));
      },
    };
    if (!several) return {
      beside, choose: openRecord,
      scope: mode => go({ topology: mode }),
      toggle: () => go({ drawing: card.layered ? '' : 'layered' }),
    };
    return {
      beside, openRecord,
      choose: id => id !== card.id && save(stepMap(cards, n, { id, owner: graph.byId.get(id).workspace })),
      scope: mode => mode !== card.mode && save(stepMap(cards, n, { mode })),
      toggle: () => save(cards.map(c => c === card ? { ...c, layered: !c.layered } : c), true),
      back: card.trail.length ? () => { save(backInMap(cards, n)); focusMap(n); } : null,
      expand: () => setSolo(solo === n ? 0 : n),
      close: () => close(card),
    };
  }
  function close(card) {
    const left = cards.filter(c => c !== card);
    setSolo(0);
    if (left.length > 1) save(left);
    else {
      // The last one is the ordinary map again, which follows the open record.
      const [last] = left, row = graph.byId.get(last.id);
      go({ maps: '', topology: row || ['all', 'owner'].includes(last.mode) ? last.mode : 'all', drawing: last.layered ? 'layered' : '',
        ...(row ? { branch: row.workspace, record: row.localId } : last.mode === 'owner' ? { branch: last.owner, record: '' } : {}) });
    }
    focusMap(left[0].n);
  }

  const visible = cards.filter(c => !several || !solo || c.n === solo || !cards.some(x => x.n === solo));
  return (
    <>
      <p>Arrows show recorded dependencies. Including a roadmap adds no build requirement.
        {several && ' Opening an item or link changes only the map it is in.'}</p>
      {!!offline.length && <p className="rr-warn">Unavailable roadmaps omitted · {offline.join(', ')}</p>}
      {!!unowned && <p className="rr-warn">Ownership unresolved · {unowned} records omitted</p>}
      <div className={visible.length > 1 ? 'net-beside' : undefined}>
        {visible.map(card => (
          <MapCard key={card.n} {...{ card, map, graph, several }} alone={solo === card.n} {...actions(card)} />
        ))}
      </div>
    </>
  );
}

function scopeOf(map, { mode, id, owner }) {
  if (mode === 'all') return subgraph(map);
  if (mode === 'owner') return owner && map.groups.has(owner) ? subgraph(map, owner) : null;
  if (!id || !modes.some(([key]) => key === mode)) return null;
  return focusGraph(map, id, mode);
}

function MapCard({ card, map, graph, several, alone, choose, scope: setScope, toggle, beside, openRecord, back, expand, close }) {
  const { n, from, mode, id, owner, layered } = card;
  const [q, setQ] = useKeptFilter(['roadmap map', String(n)]);
  const scope = useMemo(() => scopeOf(map, { mode, id, owner }), [map, mode, id, owner]);
  const plot = useMemo(() => scope && layout(scope.nodes, scope.links, false, layered), [scope, layered]);
  const selected = graph.byId.get(id);
  const heading = mode === 'all' ? 'Across roadmaps' : mode === 'owner' ? owner : selected?.id;
  const cross = scope?.links.filter(e => graph.byId.get(e.from).workspace !== graph.byId.get(e.to).workspace);
  const query = q.trim().toLowerCase();
  const found = useMemo(() => query && scope
    ? [...scope.nodes, ...scope.isolated].filter(r => (r.id + ' ' + r.title).toLowerCase().includes(query)) : null, [scope, query]);
  const matches = found && new Set(found.map(r => r.id));
  const rows = matches ? { ...scope, links: scope.links.filter(e => matches.has(e.from) || matches.has(e.to)) } : scope;
  const name = 'Map ' + n;
  const body = (
    <>
      {several && (
        <div className="rr-line rr-between net-card-head">
          <strong>{name}{from ? ' · from map ' + from : ''}</strong>
          <div className="rr-line">
            {back && <button data-rm={'map-back-' + n} onClick={back}><ArrowLeft />Back in this map</button>}
            <button aria-pressed={alone} onClick={expand}><Maximize2 />{alone ? 'Show all maps' : 'Only this map'}</button>
            <button aria-label={'Close map ' + n} onClick={() => { setQ(''); close(); }}><X /></button>
          </div>
        </div>
      )}
      <div className="rr-line" role="group" aria-label="Map scope">
        {modes.map(([key, title]) => (
          <button key={key} aria-pressed={mode === key} data-rm={'portfolio-' + key + (several ? '-' + n : '')}
            disabled={key === 'owner' ? !owner : key !== 'all' && !selected} onClick={() => setScope(key)}>
            {title}
          </button>
        ))}
      </div>
      {mode === 'direct' && <small>Includes links between immediate neighbors.</small>}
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
          <input type="search" className="net-find" aria-label={'Find in map ' + n} placeholder="Find in this map…"
            value={q} onChange={e => setQ(e.target.value)} />
          {found && (
            <div className="rr-panel net-results" role="group" aria-label={'Matches in map ' + n}>
              <small role="status">{found.length} {found.length === 1 ? 'match' : 'matches'}{found.length > 12 && ' · first 12 shown'}</small>
              {found.slice(0, 12).map(r => <button key={r.id} onClick={() => choose(r.id)}>{r.id} · {r.title}</button>)}
            </div>
          )}
          {selected && (
            <div className="rr-line net-chosen" role="group" aria-label={'Chosen in map ' + n}>
              <span><strong>{selected.id}</strong> · {selected.title} · {graphStatus(selected)}</span>
              <button data-rm={'map-beside-' + n} disabled={beside.full} onClick={() => beside.add(selected.id)}>Open a map beside</button>
              {openRecord && <button data-rm={'map-record-' + n} onClick={() => openRecord(selected.id)}>Open record</button>}
              {beside.full && <small>{MOST_MAPS} maps are open. Close one first.</small>}
            </div>
          )}
          {plot.nodes.length > 0 ? (
            <section className="rr-panel rr-left">
              <NetworkCanvas key={JSON.stringify([mode, heading, layered])} {...{ plot, heading, choose, layered, matches }}
                label={several ? name + ', dependency map' : undefined}
                groups={false} selected={selected?.id} zoomToSelection={false} start={['all', 'owner'].includes(mode) ? undefined : selected?.id}
                toggleLayout={plot.large ? toggle : null} />
              <div className="rr-line net-legend">
                <span>Arrow keys move. {several ? 'Enter follows the item in this map.' : 'Enter opens the owning record.'}</span>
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
          <FeatureLinks index={graph} cycles={plot.nodes.filter(node => node.cycle)} {...{ choose, selected }} scope={rows} />
        </>
      )}
    </>
  );
  return <section className={several ? 'net-card' : undefined} data-map={n} tabIndex={-1} aria-label={several ? name : 'Dependency map view'}>{body}</section>;
}
