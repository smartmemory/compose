import { laneGeometry } from './laneGeometry.js';
import { LaneEdges } from './LaneEdges.jsx';
import React, { useState } from 'react';
import { GitMerge } from 'lucide-react';
import { Status } from './Feature.jsx';
import { ownerSays, shownOf } from './model.js';

function useDiagramWidth(viewport, asRows) {
  const [width, setWidth] = useState(0);
  React.useLayoutEffect(() => {
    const host = viewport.current;
    if (asRows || !host || typeof ResizeObserver === 'undefined') return;
    const measure = () => setWidth(host.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [viewport, asRows]);
  return width;
}

export function LaneDiagram({ path, plan, criticalOnly, selected, inspect, rows, target }) {
  const [hover, setHover] = useState(null);
  const viewport = React.useRef(null);
  const columns = path.columns.map((items) => items.filter((r) => !criticalOnly || path.critical.has(r.id)));
  const asRows = rows || columns.length > 32 || columns.reduce((n, c) => n + c.length, 0) > 250;
  const available = useDiagramWidth(viewport, asRows);
  const edges = path.edges.filter((e) => !criticalOnly || e.critical);
  const diagram = !asRows && laneGeometry(columns, available, edges);
  const vertical = diagram?.vertical;
  React.useLayoutEffect(() => {
    const host = viewport.current;
    const card = host?.querySelector('[aria-pressed=true]');
    if (!host || !card) return;
    if ((vertical || asRows) && selected === target) {
      host.scrollTop = 0;
      return;
    }
    const a = host.getBoundingClientRect(),
      b = card.getBoundingClientRect();
    if (b.left < a.left || b.right > a.right) host.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
    if (b.top < a.top || b.bottom > a.bottom) host.scrollTop += b.top - a.top - (a.height - b.height) / 2;
  }, [path, criticalOnly, selected, target, asRows, available, vertical]);
  if (asRows) return <LaneRows {...{ columns, viewport, rows, selected, inspect, path, plan }} />;
  const { points, stacks, width, height, stride, cardHeight, header } = diagram;
  const pick = hover;
  const near = new Set([pick]);
  for (const e of edges) if (e.from === pick || e.to === pick) near.add(e.from).add(e.to);
  const highlight = points.has(pick);
  return (
    <div ref={viewport} className="lp-scroll" tabIndex={0} aria-label="Parallel dependency lanes">
      <div className="lp-field" data-vertical={vertical} style={{ width, height }}>
        <LaneEdges {...{ diagram, edges, pick, highlight }} />
        {columns.map((items, i) => (
          <div key={i} className="lp-stack" style={stacks[i]}>
            <div className="lp-caption" style={{ height: header }}>
              Stage {i + 1} <span>{items.length}</span>
              {vertical && items.length > 1 && !path.blocked && !items.some(row => plan.releaseHolds?.has(row.id)) && (
                <em>In parallel</em>
              )}
            </div>
            {items.map((row) => (
              <LaneCard key={row.id} {...{ row, path, plan, selected, highlight, near, setHover, inspect, stride, cardHeight }} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// Text mode remains available for large or deeply connected targets.
function LaneRows({ columns, viewport, rows, selected, inspect, path, plan }) {
  return (
    <div className="lp-rows" ref={viewport}>
      {!rows && <small>Large path shown as rows. Pick a closer target to see its diagram.</small>}
      {columns.map((items, i) => (
        <StageRows key={i} {...{ items, i, selected, inspect, path, plan }} />
      ))}
    </div>
  );
}

function StageRows({ items, i, selected, inspect, path, plan }) {
  const [limit, setLimit] = useState(40);
  const end = Math.max(limit, items.findIndex((r) => r.id === selected) + 1);
  return (
    <section>
      <h3>
        Stage {i + 1} · {items.length}
      </h3>
      {items.slice(0, end).map((r) => (
        <button key={r.id} aria-pressed={r.id === selected} data-rm={'lane-' + r.id} onClick={() => inspect(r.id)}>
          <b>{r.code ?? r.id}</b> {path.critical.has(r.id) && <span>Critical</span>}
          <Status value={shownOf(r)} id={r.id} says={ownerSays(r)} />
          {plan.releaseHolds?.has(r.id) && <small className="rr-warn">{plan.releaseHolds.get(r.id).reason}</small>}
          {!plan.inside(r) && <small>Outside scope</small>}
          <small>{r.title}</small>
          <small>{r.depends_on.length ? 'Depends on ' + r.depends_on.join(', ') : 'No recorded prerequisites'}</small>
        </button>
      ))}
      {items.length > end && <button onClick={() => setLimit(end + 40)}>Show more in stage {i + 1}</button>}
    </section>
  );
}

// A card inspects the step without switching the target.
function LaneCard({ row, path, plan, selected, highlight, near, setHover, inspect, stride, cardHeight }) {
  const critical = path.critical.has(row.id);
  const outside = !plan.inside(row);
  const join = row.depends_on.filter((id) => plan.level.has(id)).length > 1;
  const release = plan.releaseHolds?.get(row.id);
  const caption = [
    row.id,
    row.title,
    release?.reason,
    critical ? 'Critical path' : '',
    join ? 'Join' : '',
    outside ? 'Outside scope' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <button
      className="lp-card"
      style={{ height: cardHeight, marginBottom: stride - cardHeight }}
      title={caption}
      aria-label={caption}
      aria-pressed={row.id === selected}
      data-critical={critical}
      data-outside={outside}
      data-muted={highlight && !near.has(row.id)}
      data-rm={'lane-' + row.id}
      onMouseEnter={() => setHover(row.id)}
      onMouseLeave={() => setHover(null)}
      onFocus={() => setHover(row.id)}
      onBlur={() => setHover(null)}
      onClick={() => inspect(row.id)}
    >
      <b>{row.code ?? row.id}</b>
      <span>{row.title}</span>
      <small>
        {join && <GitMerge />}
        {release ? 'Release hold' : plan.held.has(row.id) ? 'Blocked' : outside ? row.project || 'Outside' : critical ? 'Critical' : 'Parallel'}
      </small>
    </button>
  );
}
