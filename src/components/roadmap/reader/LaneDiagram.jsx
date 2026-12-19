import { LaneEdges } from './LaneEdges.jsx';
import React, { useState } from 'react';
import { GitMerge } from 'lucide-react';
import { Status } from './Feature.jsx';

// Fixed card gutters keep crossing links out of labels. An edge joins the
// earlier card's right side to the later one's left, with its arrow at start.
const step = 168,
  stride = 82,
  gutter = 30,
  header = 44,
  cardHeight = 64;
function geometry(columns) {
  const points = new Map();
  columns.forEach((items, i) =>
    items.forEach((row, j) =>
      points.set(row.id, {
        x: i * step + gutter / 2,
        y: header + j * stride,
      }),
    ),
  );
  return points;
}
export function LaneDiagram({ path, plan, criticalOnly, selected, inspect, rows }) {
  const [hover, setHover] = useState(null);
  const viewport = React.useRef(null);
  React.useLayoutEffect(() => {
    const host = viewport.current;
    const card = host?.querySelector('[aria-pressed=true]');
    if (!host || !card) return;
    const a = host.getBoundingClientRect(),
      b = card.getBoundingClientRect();
    if (b.left < a.left || b.right > a.right) host.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
    if (b.top < a.top || b.bottom > a.bottom) host.scrollTop += b.top - a.top - (a.height - b.height) / 2;
  }, [path, criticalOnly, selected, rows]);
  const columns = path.columns.map((items) => items.filter((r) => !criticalOnly || path.critical.has(r.id)));
  const points = geometry(columns);
  const edges = path.edges.filter((e) => !criticalOnly || e.critical);
  const pick = hover;
  const near = new Set([pick]);
  for (const e of edges) if (e.from === pick || e.to === pick) near.add(e.from).add(e.to);
  const highlight = points.has(pick);
  const height = header + columns.reduce((max, items) => Math.max(max, items.length), 0) * stride;
  const width = step * columns.length;
  if (rows || points.size > 250 || columns.length > 32)
    return <LaneRows {...{ columns, viewport, rows, selected, inspect, path, plan }} />;
  return (
    <div ref={viewport} className="lp-scroll" tabIndex={0} aria-label="Parallel dependency lanes">
      <div className="lp-field" style={{ width, height }}>
        <LaneEdges {...{ width, height, edges, pick, points, highlight, step, gutter, cardHeight }} />
        {columns.map((items, i) => (
          <div key={i} className="lp-stack" style={{ left: i * step, width: step }}>
            <div className="lp-caption">
              Stage {i + 1} <span>{items.length}</span>
            </div>
            {items.map((row) => (
              <LaneCard key={row.id} {...{ row, path, plan, selected, highlight, near, setHover, inspect }} />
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
        <section key={i}>
          <h3>
            Stage {i + 1} · {items.length}
          </h3>
          {items.map((r) => (
            <button key={r.id} aria-pressed={r.id === selected} data-rm={'lane-' + r.id} onClick={() => inspect(r.id)}>
              <b>{r.code ?? r.id}</b> {path.critical.has(r.id) && <span>Critical</span>}
              <Status value={r.status} />
              {!plan.inside(r) && <small>Outside scope</small>}
              <small>{r.title}</small>
              <small>
                {r.depends_on.length ? 'Depends on ' + r.depends_on.join(', ') : 'No recorded prerequisites'}
              </small>
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

// A card inspects the step without switching the target.
function LaneCard({ row, path, plan, selected, highlight, near, setHover, inspect }) {
  const critical = path.critical.has(row.id);
  const outside = !plan.inside(row);
  const join = row.depends_on.filter((id) => plan.level.has(id)).length > 1;
  const caption = [
    row.id,
    row.title,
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
      <span>{row.code ?? row.id}</span>
      <small>
        {join && <GitMerge />}
        {plan.held.has(row.id) ? 'Blocked' : outside ? row.project || 'Outside' : critical ? 'Critical' : 'Parallel'}
      </small>
    </button>
  );
}
