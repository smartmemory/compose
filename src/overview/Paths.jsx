import ExpandVisual from '../components/ExpandVisual.jsx';
// Focus one recorded dependency graph. The list keeps every prerequisite readable on small screens.
import React, { useState } from 'react';
import {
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
import { PlanNext } from './PlanNext.jsx';
import { Initiatives, ScopeChoice } from './Initiatives.jsx';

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

/** COMP-INITIATIVE-PATHS: the Dependencies page. With no initiative reader (`initiatives` absent) it is the effort view alone. */
export function Dependencies(props) {
  if (!props.initiatives) return <PathView {...props} />;
  return (
    <>
      <ScopeChoice initiative={props.initiative} setInitiative={props.setInitiative} />
      {props.initiative ? <Initiatives {...props} /> : <PathView {...props} />}
    </>
  );
}

export function PathView({ data, compact = false, focus, choose, open, go, plan, toggle, scope, area, pick }) {
  const draft = !compact && <PlanNext {...{ data, scope, plan, toggle, open, choose, focus, area, pick }} />;
  const [rows, setRows] = useState(false);
  // An effort is on the planner when it has recorded step order inside it or a recorded link to another effort.
  const graphOf = effortGraph(data);
  const inner = (e) => e.pieces.some((p) => data.edges.some((x) => x.kind !== 'owner' && x.from === p.id));
  const available = data.efforts.filter((e) => inner(e) || graphOf.before.has(e.id) || graphOf.after.has(e.id));
  const effort =
    available.find((e) => e.id === focus) || available.find((e) => e.state === 'moving') || available[0];
  if (!effort)
    return (
      <>
        <p>
          No dependencies reported. <button onClick={() => go('work')}>Browse work</button>
        </p>
        {draft}
      </>
    );
  const graph = layout(effort, data.edges);
  return (
    <section data-visual="panel" className="paths">
      <div className="sectionHead">
        <h2>{compact ? 'Dependency path' : 'Recorded dependencies'}</h2>
        <ExpandVisual name="Dependency path" />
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
      {draft}
    </section>
  );
}

/** The effort view's places: one curve per link. */
function columns({ levels, nodes }) {
  const height = Math.max(2, ...levels.map((l) => l.length)) * 76 + 30;
  const x = (node) => (node.depth + 0.5) * 205 + 2;
  const y = (node) =>
    height / 2 + (levels[node.depth].indexOf(node) - (levels[node.depth].length - 1) / 2) * 76;
  const path = (id, n) => {
    const p = nodes.get(id), a = x(p) + 79, b = x(n) - 81, c = (a + b) / 2;
    return 'M' + a + ' ' + y(p) + ' C' + c + ' ' + y(p) + ' ' + c + ' ' + y(n) + ' ' + b + ' ' + y(n);
  };
  return { width: levels.length * 205 + 5, height, x, y, path };
}

/**
 * Initiatives.jsx extras: `marks` ({nodes, links}: Sets) keeps a set of paths lit while a step is inspected, `place` (the
 * shape `columns` returns, plus `card`, the card height) replaces the places, `n.words` and `n.body` the effort state's words.
 */
export function Diagram({ graph, open, marks = null, place = null }) {
  const [hot, highlight] = useState(null);

  const { levels } = graph;
  const { width, height, x, y, path, card } = place ?? columns(graph);
  const near = (n) => hot === n.id || n.parents.includes(hot) || n.children.includes(hot);
  const related = (n) => (hot && near(n)) || (marks ? marks.nodes.has(n.id) : !hot);
  const lit = (from, to) => Boolean((hot && (hot === from || hot === to)) || marks?.links.has(from + ' > ' + to));
  const words = (n) => n.words ?? statuses[n.state];
  const links = levels.flat().flatMap((n) => n.parents.map((id) => ({ id, n, on: lit(id, n.id) })));
  if (place) links.sort((a, b) => a.on - b.on); // a lit link is drawn over the others
  return (
    <div className="canvas">
      <div style={{ minWidth: place?.minWidth ?? width, height, position: 'relative' }}>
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
          {links.map(({ id, n, on }) => (
            <path
              key={id + n.id}
              data-link={n.words ? id + ' > ' + n.id : undefined}
              fill="none"
              stroke={on ? 'var(--accent)' : 'var(--line)'}
              strokeWidth="1.5"
              markerEnd="url(#arrow)"
              d={path(id, n)}
            />
          ))}
        </svg>
        {levels.flat().map((n) => (
          <button
            key={n.id}
            className={'node ' + n.state + (n.body ? ' stepNode' : '') + (related(n) ? '' : ' dim')}
            title={n.name + ' · ' + words(n)}
            aria-label={n.words ? n.name + '. ' + n.words : undefined}
            data-focus={n.words ? 'node:' + n.id : undefined}
            style={{ left: (x(n) / width) * 100 + '%', top: y(n), width: (158 / width) * 100 + '%', height: card }}
            onFocus={() => highlight(n.id)}
            onBlur={() => highlight(null)}
            onMouseEnter={() => highlight(n.id)}
            onMouseLeave={() => highlight(null)}
            onClick={() => open(n)}
          >
            {n.body ?? (
              <>
                <State state={n.state} iconOnly />
                <span>{n.name}</span>
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
