// COMP-OVERVIEW-1 (plan section 1): the area rail, an effort's links to other efforts, and a step's relations by kind.
// Every relation shown here is a served edge with its label and citations; nothing is inferred.
import React from 'react';
import { Folder, LayoutGrid } from 'lucide-react';
import { State } from './Paths.jsx';
import SourceCite from '../components/first/shared/SourceCite.jsx';
import { areaName, cyclic, effortGraph, linkWhy, ownerHolds, trace, unresolvedOf } from './links.js';

// ---- 1. Area rail ---------------------------------------------------------------------------------------------------
/** Work areas from the work map. Null areas = map unreadable (said so); an empty area shows its 0. */
export function AreaRail({ data, area, pick }) {
  return (
    <nav aria-label="Work areas" className="areas" data-testid="overview-areas">
      <h3>Work areas</h3>
      {data.areas == null ? (
        <p className="muted" data-testid="overview-areas-unavailable">
          Work map unavailable. Areas cannot be shown; all work is listed together.
        </p>
      ) : (
        <>
          <button aria-pressed={!area} onClick={() => pick('')} data-testid="overview-area-all">
            <LayoutGrid />
            <span>All areas</span>
          </button>
          {data.areas.map((a) => (
            <button
              key={a.id}
              title={a.name}
              aria-pressed={area === a.id}
              data-testid={'overview-area-' + a.id}
              onClick={() => pick(a.id)}
            >
              <Folder />
              <span>{a.name}</span>
              <b>{a.count}</b>
            </button>
          ))}
          {!data.areas.length && <p className="muted">The work map has no areas.</p>}
        </>
      )}
    </nav>
  );
}

// ---- 2. Citations ---------------------------------------------------------------------------------------------------
export function Evidence({ edges }) {
  const seen = new Set();
  const items = edges.flatMap((x) => x.evidence ?? []).filter((v) => {
    const k = v.label + '|' + v.cite;
    return seen.has(k) ? false : seen.add(k);
  });
  return (
    <small className="evidence">
      {items.map((v) => (
        // fix r2 (Astra Q1, Q4): each citation opens the line that states it now, wrapped and inside the window
        <SourceCite key={v.label + v.cite} as="code" text={(v.label ? v.label + ' · ' : '') + v.cite} cites={[v.cite]} />
      ))}
    </small>
  );
}

// ---- 3. Effort links ------------------------------------------------------------------------------------------------
/** Prerequisite and downstream efforts (followable), unresolved references, and a cycle named, never ordered. */
export function EffortLinks({ e, data, open }) {
  const graph = effortGraph(data);
  const effortOf = (id) => data.efforts.find((x) => x.id === id);
  const onCycle = cyclic(graph).has(e.id);
  const before = graph.before.get(e.id) ?? [];
  const after = graph.after.get(e.id) ?? [];
  const missing = unresolvedOf(data, e);
  const row = ({ id, edges }) => {
    const x = effortOf(id);
    const where = x.area && x.area !== e.area ? areaName(data.areas, x.area) ?? x.area : null;
    return (
      <div key={id} className="itemLine linkRow">
        <button className="linkOpen" data-testid={'overview-link-' + id} onClick={() => open(x)}>
          <State state={x.state} />
          <span>
            {x.name}
            {where && <small>in {where}</small>}
          </span>
        </button>
        <Evidence edges={edges} />
      </div>
    );
  };
  const far = (way) => trace(graph, e.id, way).filter((t) => t.depth > 1);
  return (
    <section className="effortLinks" data-testid="overview-effort-links">
      <h3>Linked work</h3>
      {onCycle && (
        <p className="caution" data-testid="overview-cycle">
          This effort sits on a recorded cycle. No order is shown for it; check the dependency records.
        </p>
      )}
      {!before.length && !after.length && !missing.length && (
        <p className="muted" data-testid="overview-unlinked">No recorded links to other efforts.</p>
      )}
      {!!before.length && <h4>Needed first</h4>}
      {before.map(row)}
      {far('before').length > 0 && <p className="muted">{far('before').length} more further back. Open one to follow it.</p>}
      {!!after.length && <h4>Unlocks</h4>}
      {after.map(row)}
      {far('after').length > 0 && <p className="muted">{far('after').length} more further on. Open one to follow it.</p>}
      {!!missing.length && <h4>References not placed here</h4>}
      {missing.map((l) => (
        <p key={l.from + l.ref + l.kind} className="muted">
          {l.ref}: {linkWhy(l)} <code>{l.cite}</code>
        </p>
      ))}
    </section>
  );
}

// ---- 4. Step relations ----------------------------------------------------------------------------------------------
const KIND_TITLE = { after: 'Wave order', depends_on: 'Needed first', waits_on: 'Waits on (recorded)' };
/** A step's prerequisites and unlocks grouped by kind, owner holds and plain-text waits kept as explanations. */
export function StepLinks({ p, e, data, open }) {
  const find = (id) => {
    const parent = data.efforts.find((y) => y.id === id || y.pieces.some((q) => q.id === id));
    return { parent, item: parent?.pieces.find((q) => q.id === id) };
  };
  const side = (k) => {
    const edges = data.edges.filter((x) => x.kind !== 'owner' && x[k] === p.id);
    const kinds = [...new Set(edges.map((x) => x.kind))];
    return (
      <section key={k}>
        <h3>{k === 'to' ? 'Prerequisites' : 'Unlocks'}</h3>
        {!edges.length && <p className="muted">None recorded</p>}
        {kinds.map((kind) => (
          <div key={kind}>
            <h4>{KIND_TITLE[kind] ?? kind}</h4>
            {edges
              .filter((x) => x.kind === kind)
              .map((x) => {
                const id = k === 'to' ? x.from : x.to;
                const { parent, item } = find(id);
                const other = parent && parent.id !== e.id ? parent.name : null;
                return item ? (
                  <div key={id} className="itemLine linkRow">
                    <button className="linkOpen" onClick={() => open(item, parent)}>
                      <State state={item.state} />
                      <span>
                        {item.name}
                        {other && <small>in {other}</small>}
                      </span>
                    </button>
                    <Evidence edges={[x]} />
                  </div>
                ) : (
                  <p key={id}>
                    {id} <Evidence edges={[x]} />
                  </p>
                );
              })}
          </div>
        ))}
      </section>
    );
  };
  const holds = ownerHolds(data, p.id);
  return (
    <>
      {side('to')}
      {side('from')}
      {(holds.length > 0 || p.waits.length > 0) && (
        <section data-testid="overview-step-waits">
          <h3>Also waiting on</h3>
          {holds.map((x) => (
            <p key={x.cite}>
              Your answer <Evidence edges={[x]} />
            </p>
          ))}
          {p.waits.map((w, i) => (
            <p key={i}>
              {w.text} <small className="muted">({w.source}, not a recorded link)</small> <code>{w.cite}</code>
            </p>
          ))}
        </section>
      )}
    </>
  );
}
