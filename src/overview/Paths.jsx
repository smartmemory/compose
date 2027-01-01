import ExpandVisual from '../components/ExpandVisual.jsx';
// Focus one recorded dependency graph. The list keeps every prerequisite readable on small screens.
import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CirclePause,
  Clock3,
  MessageCircleQuestion,
  GitFork,
  List,
  Maximize2,
} from 'lucide-react';
import { layout, statuses } from './model.js';
import { EffortLinks } from './Links.jsx';
import { effortGraph } from './links.js';
import { openDestination } from './destinations.js';
import { shortNames } from './stepNames.js';
import { PlanNext } from './PlanNext.jsx';
import { Initiatives, ScopeChoice } from './Initiatives.jsx';

export function State({ state, iconOnly = false }) {
  const Icon =
    { done: CheckCircle2, moving: CircleDot, next: CircleDashed, held: CirclePause, unknown: CircleHelp }[state] || Clock3;
  return (
    <span className={'state ' + state} title={statuses[state]}>
      <Icon size={15} />
      {!iconOnly && statuses[state]}
    </span>
  );
}

/** COMP-INITIATIVE-PATHS: the Dependencies page. With no initiative reader (`initiatives` absent) it is the effort view alone. */
export function Dependencies(props) {
  const { initiatives, initiative, setInitiative, workspaceId, onNavigate } = props;
  if (!initiatives && !workspaceId) return <PathView {...props} />;
  return (
    <>
      <div className="dependency-sources">
        {initiatives && <ScopeChoice {...{ initiative, setInitiative }} />}
        {workspaceId && (
          <button className="ghost" data-focus="roadmap-paths"
            onClick={() => openDestination({ view: 'roadmap-map', tab: 'lanes' }, workspaceId, onNavigate)}>
            Roadmap paths <ArrowRight size={15} />
          </button>
        )}
      </div>
      {initiatives && initiative ? <Initiatives {...props} /> : <PathView {...props} />}
    </>
  );
}

export function PathView({ data, compact = false, focus, choose, open, go, plan, toggle, scope, area, pick }) {
  const draft = !compact && <PlanNext {...{ data, scope, plan, toggle, open, choose, focus, area, pick }} />;
  const [rows, setRows] = useState(() =>
    !compact && typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 620px)')?.matches),
  );
  const [picked, pickStep] = useState(null);
  const path = React.useRef(null);
  // Include the two endpoints of every recorded dependency. An owner question is a separate hold.
  const graphOf = effortGraph(data);
  const connected = new Set(data.edges.filter(x => x.kind !== 'owner').flatMap(x => [x.from, x.to]));
  const available = data.efforts.filter(e =>
    e.pieces.some(p => connected.has(p.id)) || graphOf.before.has(e.id) || graphOf.after.has(e.id));
  const effort =
    available.find((e) => e.id === focus) || available.find((e) => e.state === 'moving') || available[0];
  if (!effort)
    return (
      <>
        <p>
          No dependencies reported for efforts. <button onClick={() => go('work')}>Browse work</button>
        </p>
        {draft}
      </>
    );
  const graph = layout(effort, data.edges);
  for (const [id, short] of shortNames(effort)) graph.nodes.get(id).short = short;
  const selected = picked?.effort === effort.id ? picked.step : null;
  function inspect(step) {
    pickStep({ effort: effort.id, step: step.id });
    open(step, effort);
  }
  function switchView() {
    setRows(!rows);
    if (!selected) return;
    requestAnimationFrame(() => {
      const card = path.current?.querySelector(
        rows ? '.canvas [data-step][aria-pressed=true]' : '.pathRows [data-step][aria-pressed=true]',
      );
      if (!card) return;
      card.focus({ preventScroll: true });
      card.scrollIntoView?.({ block: 'nearest', inline: 'center' });
    });
  }
  function stepRow(step) {
    const after = step.parents.length
      ? 'After ' + step.parents.map(id => graph.nodes.get(id).short ?? graph.nodes.get(id).name).join(' + ')
      : 'No prerequisites recorded inside this effort';
    return (
      <button className="itemLine" key={step.id} data-step={step.id}
        aria-label={[step.decisionNote ? 'Check decision' : statuses[step.state], step.short, step.name, after].filter(Boolean).join(' ')}
        aria-pressed={selected === step.id} onClick={() => inspect(step)}>
        <State state={step.state} />
        <span>
          {step.short ?? step.name}
          {step.short && <small>{step.name}</small>}
          {step.decisionNote && <small className="caution">{step.decisionNote}</small>}
          <small>{after}</small>
        </span>
      </button>
    );
  }
  // The Monitor shows progress (arrows toward the next step); the planner shows what each step depends on.
  const title = compact ? 'Build progress' : 'Dependency path';
  return (
    <section ref={path} data-visual="panel" className={compact ? 'paths compactPath' : 'paths effortPath'}>
      <div className="sectionHead">
        <h2>{compact ? title : 'Recorded dependencies'}</h2>
        <ExpandVisual name={title} />
        <select
          aria-label={'Select effort for ' + title.toLowerCase()}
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
          <button className="ghost viewStyle" onClick={switchView}>
            {rows ? <GitFork /> : <List />}
            {rows ? 'Graph' : 'List'}
          </button>
        )}
      </div>
      {!compact && <p className="muted">{effort.name}</p>}
      {!!graph.levels.length && !rows && (
        <>
          <small className="muted">A → B means A {compact ? 'comes before' : 'depends on'} B</small>
          <Diagram key={effort.id} graph={graph} open={inspect} selected={selected} forward={compact} />
        </>
      )}
      <div className={rows ? 'pathRows' : 'smallPath'}>
        {graph.levels.map((level, i) => (
          <div key={i}>
            <h3>Step {i + 1}</h3>
            {level.map(stepRow)}
          </div>
        ))}
      </div>
      {graph.unresolved.length > 0 && (
        <div className="pathRows">
          <p className="caution">
            Cannot order {graph.unresolved.length} linked items. Check for cycles in the source.
          </p>
          {graph.unresolved.map(stepRow)}
        </div>
      )}
      {graph.loose.length > 0 && (
        <details className="pathRows">
          <summary>{graph.loose.length} items without links inside this effort</summary>
          {graph.loose.map(stepRow)}
        </details>
      )}
      {!compact && <EffortLinks e={effort} data={data} open={open} />}
      {draft}
    </section>
  );
}

/** The effort view's places: one line per link, which never runs behind another card. */
function columns({ levels, nodes }) {
  const height = Math.max(2, ...levels.map((l) => l.length)) * 76 + 30;
  const x = (node) => (node.depth + 0.5) * 205 + 2;
  const y = (node) =>
    height / 2 + (levels[node.depth].indexOf(node) - (levels[node.depth].length - 1) / 2) * 76;
  // A link that skips levels crosses each one level, in the free height nearest to its straight course.
  const lane = (level, wanted) => {
    const cards = levels[level].map(y);
    if (cards.every((card) => Math.abs(card - wanted) >= 38)) return wanted;
    const gaps = [cards[0] - 38, ...cards.map((card) => card + 38)]; // 38: half the step between two cards
    return gaps.reduce((best, gap) => (Math.abs(gap - wanted) < Math.abs(best - wanted) ? gap : best));
  };
  const path = (id, n) => {
    const p = nodes.get(id), from = y(p);
    let a = x(p) + 79, at = from, d = 'M' + a + ' ' + at;
    const curve = (b, to) => {
      const c = (a + b) / 2;
      d += ' C' + c + ' ' + at + ' ' + c + ' ' + to + ' ' + b + ' ' + to;
      at = to;
    };
    for (let level = p.depth + 1; level < n.depth; level++) {
      const middle = x({ depth: level });
      curve(middle - 81, lane(level, from + ((y(n) - from) * (level - p.depth)) / (n.depth - p.depth)));
      a = middle + 79;
      d += ' L' + a + ' ' + at;
    }
    curve(x(n) - 81, y(n));
    return d;
  };
  return { width: levels.length * 205 + 5, height, x, y, path };
}

/**
 * Initiatives.jsx extras: `marks` ({nodes, links}: Sets) keeps a set of paths lit while a step is inspected, `place` (the
 * shape `columns` returns, plus `card`, the card height) replaces the places, `n.words` and `n.body` the effort state's words.
 * `forward` points each arrow at the following step instead of at the prerequisite; `n.short` is shown in place of the name.
 */
export function Diagram({ graph, open, marks = null, place = null, selected = null, forward = false }) {
  const marker = React.useId();
  const [hot, highlight] = useState(null);

  const { levels } = graph;
  const { width, height, x, y, path, card } = place ?? columns(graph);
  const near = (n) => hot === n.id || n.parents.includes(hot) || n.children.includes(hot);
  const related = (n) => (hot && near(n)) || (marks ? marks.nodes.has(n.id) : !hot);
  const lit = (from, to) => Boolean((hot && (hot === from || hot === to)) || marks?.links.has(from + ' > ' + to));
  const full = (n) => (n.short ? n.short + '. ' + n.name : n.name);
  const shown = (n) => n.short ?? n.name;
  const words = (n) => n.words ?? (n.decisionNote ? 'Check decision · ' + n.decisionNote : statuses[n.state]);
  const links = levels.flat().flatMap((n) => n.parents.map((id) => ({ id, n, on: lit(id, n.id) })));
  if (place || hot) links.sort((a, b) => a.on - b.on); // a lit link is drawn over the others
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
              id={marker}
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
              key={JSON.stringify([id, n.id])}
              data-link={n.words ? id + ' > ' + n.id : undefined}
              fill="none"
              stroke={on ? 'var(--accent)' : 'var(--line)'}
              strokeWidth="1.5"
              {...{ [forward ? 'markerEnd' : 'markerStart']: 'url(#' + marker + ')' }}
              d={path(id, n)}
            >
              <title>{forward ? shown(graph.nodes.get(id)) + ' comes before ' + shown(n) : n.id + ' depends on ' + id}</title>
            </path>
          ))}
        </svg>
        {levels.flat().map((n) => (
          <button
            key={n.id}
            data-step={n.id}
            aria-pressed={n.words ? undefined : n.id === selected}
            className={'node ' + n.state + (n.body ? ' stepNode' : '') + (related(n) ? '' : ' dim')}
            title={full(n) + ' · ' + words(n)}
            aria-label={full(n) + '. ' + words(n)}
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
                {n.decisionNote ? <MessageCircleQuestion className="caution" aria-hidden="true" /> : <State state={n.state} iconOnly />}
                <span>{n.short ?? n.name}</span>
              </>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
