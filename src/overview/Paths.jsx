// Focus one recorded dependency graph. The list keeps every prerequisite readable on small screens.
import React, { useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  CirclePause,
  Clock3,
  GitFork,
  List,
  Maximize2,
} from 'lucide-react';
import { layout, statuses } from './model.js';
import { EffortLinks } from './Links.jsx';
import { effortGraph } from './links.js';

export function State({ state, iconOnly = false }) {
  const Icon =
    { done: CheckCircle2, moving: CircleDot, next: CircleDashed, held: CirclePause }[state] || Clock3;
  return (
    <span className={'state ' + state} title={statuses[state]}>
      <Icon size={15} />
      {!iconOnly && statuses[state]}
    </span>
  );
}

export function PathView({ data, compact = false, focus, choose, open, go, plan, toggle }) {
  const [rows, setRows] = useState(false);
  // An effort is on the planner when it has recorded step order inside it or a recorded link to another effort.
  const graphOf = effortGraph(data);
  const inner = (e) => e.pieces.some((p) => data.edges.some((x) => x.kind !== 'owner' && x.from === p.id));
  const available = data.efforts.filter((e) => inner(e) || graphOf.before.has(e.id) || graphOf.after.has(e.id));
  const effort =
    available.find((e) => e.id === focus) || available.find((e) => e.state === 'moving') || available[0];
  if (!effort)
    return (
      <p>
        No dependencies reported. <button onClick={() => go('work')}>Browse work</button>
      </p>
    );
  const graph = layout(effort, data.edges);
  return (
    <section className="paths">
      <div className="sectionHead">
        <h2>{compact ? 'Dependency path' : 'Recorded dependencies'}</h2>
        <select
          aria-label="Select effort for dependency path"
          value={effort.id}
          onChange={(e) => choose(e.target.value)}
        >
          {available.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        {compact ? (
          <button className="ghost" title="Open planner" onClick={() => go('plan')}>
            Open planner <Maximize2 size={14} />
          </button>
        ) : (
          <button className="ghost viewStyle" onClick={() => setRows(!rows)}>
            {rows ? <GitFork /> : <List />}
            {rows ? 'Graph' : 'List'}
          </button>
        )}
      </div>
      {!compact && <p className="muted">{effort.name}</p>}
      {!rows && <Diagram key={effort.id} graph={graph} open={(p) => open(p, effort)} />}
      <div className={rows ? '' : 'smallPath'}>
        {graph.levels.map((level, i) => (
          <div key={i}>
            <h3>Step {i + 1}</h3>
            {level.map((p) => (
              <button className="itemLine" key={p.id} onClick={() => open(p, effort)}>
                <State state={p.state} />
                <span>
                  {p.name}
                  <small>
                    {p.parents.length
                      ? 'After ' + p.parents.map((id) => graph.nodes.get(id).name).join(' + ')
                      : 'No recorded prerequisites'}
                  </small>
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
      {graph.unresolved.length > 0 && (
        <p className="caution">
          Cannot order {graph.unresolved.length} linked items. Check for cycles in the source.
        </p>
      )}
      {graph.loose.length > 0 && (
        <details>
          <summary>{graph.loose.length} items without links</summary>
          {graph.loose.map((p) => (
            <button className="itemLine" key={p.id} onClick={() => open(p, effort)}>
              {p.name}
            </button>
          ))}
        </details>
      )}
      {!compact && <EffortLinks e={effort} data={data} open={open} />}
      {!compact && <Shortlist {...{ data, plan, toggle, open }} />}
    </section>
  );
}

function Diagram({ graph, open }) {
  const [hot, highlight] = useState(null);

  const { levels, nodes } = graph;
  const height = Math.max(2, ...levels.map((l) => l.length)) * 76 + 30;
  const width = levels.length * 205 + 5;
  const x = (node) => (node.depth + 0.5) * 205 + 2;
  const y = (node) =>
    height / 2 + (levels[node.depth].indexOf(node) - (levels[node.depth].length - 1) / 2) * 76;
  const related = (n) => !hot || hot === n.id || n.parents.includes(hot) || n.children.includes(hot);
  return (
    <div className="canvas">
      <div style={{ minWidth: width, height, position: 'relative' }}>
        <svg
          viewBox={'0 0 ' + width + ' ' + height}
          preserveAspectRatio="none"
          width="100%"
          height={height}
          aria-hidden="true"
        >
          <defs>
            <marker
              id="arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M0 0L8 4L0 8" fill="context-stroke" />
            </marker>
          </defs>
          {levels.flat().flatMap((n) =>
            n.parents.map((id) => {
              const p = nodes.get(id),
                a = x(p) + 79,
                b = x(n) - 81,
                c = (a + b) / 2;
              return (
                <path
                  key={id + n.id}
                  fill="none"
                  stroke={hot === id || hot === n.id ? 'var(--accent)' : 'var(--line)'}
                  strokeWidth="1.5"
                  markerEnd="url(#arrow)"
                  d={
                    'M' + a + ' ' + y(p) + ' C' + c + ' ' + y(p) + ' ' + c + ' ' + y(n) + ' ' + b + ' ' + y(n)
                  }
                />
              );
            }),
          )}
        </svg>
        {levels.flat().map((n) => (
          <button
            key={n.id}
            className={'node ' + n.state + (related(n) ? '' : ' dim')}
            title={n.name + ' · ' + statuses[n.state]}
            style={{ left: (x(n) / width) * 100 + '%', top: y(n), width: (158 / width) * 100 + '%' }}
            onFocus={() => highlight(n.id)}
            onBlur={() => highlight(null)}
            onMouseEnter={() => highlight(n.id)}
            onMouseLeave={() => highlight(null)}
            onClick={() => open(n)}
          >
            <State state={n.state} iconOnly />
            <span>{n.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Shortlist({ data, plan, toggle, open }) {
  const ready = data.efforts.flatMap((e) =>
    e.pieces.filter((p) => p.state === 'next').map((p) => ({ e, p })),
  );
  return (
    <section className="shortlist">
      <h2>Plan next</h2>
      <p className="muted">
        Select ready steps in priority order. This draft stays in this tab and never schedules jobs.
      </p>
      {plan.map((id, i) => (
        <div className="pair" key={id}>
          <span>
            {i + 1}. {ready.find((r) => r.p.id === id)?.p.name || id + ' · no longer ready'}
          </span>
          <button className="ghost" onClick={() => toggle(id)}>
            Remove
          </button>
        </div>
      ))}
      {ready
        .filter(({ p }) => !plan.includes(p.id))
        .map(({ p, e }) => (
          <div key={e.id + p.id} className="pair">
            <button className="textButton" onClick={() => open(p, e)}>
              {p.name}
              <ArrowUpRight />
            </button>
            <button className="outline" onClick={() => toggle(p.id)}>
              Add to plan
            </button>
          </div>
        ))}
      {!ready.length && <p>No ready steps reported.</p>}
    </section>
  );
}
