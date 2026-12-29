// A participant occupies one position regardless of how many groups it
// serves. Connections to work are neutral. Only a receipt draws an arrow.
import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Minus, Plus, Scan, UserRound } from 'lucide-react';
import { action } from '../activityModel.js';
import { updateFlow } from './visit.js';

const page = 10;
const rowHeight = 75;

function visibleRows(rows, count, match) {
  const subset = rows.slice(0, count);
  for (const extra of rows.slice(count)) if (match(extra)) subset.push(extra);
  return subset;
}

export function ActivityMap({ frame, selected, choose, pulse, filtered }) {
  const saved = history.state?.flowView;
  const [zoom, scale] = useState(saved?.zoom || 1);
  const [limit, grow] = useState(saved?.limit || page);
  const [expanded, expand] = useState(saved?.expanded || '');
  const [person, focus] = useState(saved?.person || '');
  const ref = useRef(null);
  const activePerson = frame.people.find(p => p.name === person);
  const groupMatch = g => g.key === expanded || g.key === selected?.group || activePerson?.groups.has(g.key);
  const groups = visibleRows(frame.groups, limit, groupMatch);
  const people = visibleRows(frame.people, limit, p => p === activePerson || selected?.people.includes(p.name));
  const opened = groups.find(g => g.key === expanded) || (filtered && expanded !== 'closed' && groups.length === 1 ? groups[0] : null);
  const height = Math.max(225, Math.max(groups.length, people.length) * rowHeight + 28);
  const transform = { width: (zoom * 100) + '%', height };
  const scrollTo = (x, y) => ref.current?.scrollTo?.(x, y);
  useEffect(() => { scrollTo(saved?.x || 0, saved?.y || 0); }, []);
  useEffect(() => { updateFlow({ zoom, limit, expanded, person }); }, [zoom, limit, expanded, person]);
  return <section className="activity-network" aria-label="Collaboration map">
    <div className="activity-line">
      <span><b>{frame.people.length}</b> {frame.people.length === 1 ? 'participant' : 'participants'} · <b>{frame.groups.length}</b> {frame.groups.length === 1 ? 'group' : 'groups'}</span>
      <div className="activity-zoom">
        <button disabled={zoom <= 0.75} aria-label="Zoom out" onClick={() => scale(zoom - 0.25)}><Minus /></button>
        <button aria-label="Reset map" onClick={() => { scale(1); scrollTo(0, 0); }}><Scan /> {Math.round(zoom * 100)}%</button>
        <button disabled={zoom >= 2} aria-label="Zoom in" onClick={() => scale(zoom + 0.25)}><Plus /></button>
      </div>
    </div>
    <div className="activity-viewport" tabIndex={0} ref={ref} aria-label="Pan collaboration map"
      onScroll={e => updateFlow({ x: e.currentTarget.scrollLeft, y: e.currentTarget.scrollTop })}>
      <div className="activity-graph" style={transform}>
        <Edges {...{ groups, people, height, frame, selected, pulse, choose, expanded, person }} />
        {people.map((p, i) => <button key={p.name} className="activity-agent" aria-pressed={person === p.name}
          style={{ top: i * rowHeight + 14 }} title={p.name} data-linked={selected?.people.includes(p.name)}
          onClick={() => { focus(person === p.name ? '' : p.name); choose(p.last.id); }}>
          <i><UserRound /></i><span><b>{p.name}</b><small>{p.sessions.size ? p.sessions.size + (p.sessions.size === 1 ? ' session' : ' sessions') :
            p.groups.size + (p.groups.size === 1 ? ' group' : ' groups')}</small></span>
        </button>)}
        {groups.map((g, i) => <button key={g.key} className="activity-group" aria-expanded={opened === g}
          title={g.project + ' / ' + g.label} data-linked={g.key === selected?.group || activePerson?.groups.has(g.key)}
          style={{ top: i * rowHeight + 14 }} onClick={() => { expand(opened === g ? 'closed' : g.key); choose(g.last.id); }}>
          <span><small>{g.project} · {g.count} {g.count === 1 ? 'event' : 'events'}</small>
            <b>{g.label}</b><small data-kind={g.last.kind}>{action[g.last.kind]}</small></span>
          {opened === g ? <ChevronDown /> : <ChevronRight />}
        </button>)}
        {!groups.length && <div className="activity-map-empty">No matching activity at this point.</div>}
      </div>
    </div>
    {(frame.people.length > people.length || frame.groups.length > groups.length) &&
      <button className="activity-more" onClick={() => grow(n => n + page)}>Show more groups and participants</button>}
    {activePerson && <div className="activity-picker">
      <b>{person}</b>
      {[...activePerson.groups].map(id => <button key={id} onClick={() => expand(id)}>{frame.groups.find(g => g.key === id)?.label}</button>)}
      {[...activePerson.sessions].map(id => <small key={id}>{id}</small>)}
    </div>}
    {opened && <div className="activity-picker">
      <b>{opened.project} / {opened.label}</b>
      {[...opened.people].map(name => <button key={name} onClick={() => focus(name)}>{name}</button>)}
      {[...opened.work].map(([work, e]) => <button key={work} onClick={() => choose(e.id)}>{work} · {action[e.kind]}</button>)}
      {[...opened.sessions].map(id => <small key={id}>Session · {id}</small>)}
    </div>}
  </section>;
}

function Edges({ people, groups, selected, frame, pulse, choose, height, person, expanded }) {
  const id = useId().replace(/:/g, '');
  const peopleY = new Map(people.map((p, i) => [p.name, i * rowHeight + 43]));
  const paths = [];
  for (const [i, g] of groups.entries()) for (const name of g.people) {
    const a = peopleY.get(name), b = i * rowHeight + 43;
    if (a == null) continue;
    const on = person === name || expanded === g.key || (selected?.group === g.key && selected.people.includes(name));
    paths.push(<path key={JSON.stringify([name, g.key])} d={'M355 ' + a + ' C490 ' + a + ' 470 ' + b + ' 625 ' + b}
      className="activity-link" data-linked={on} vectorEffect="non-scaling-stroke" />);
  }
  return <svg className="activity-edges" viewBox={'0 0 1000 ' + height} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <marker id={id} markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto">
        <path d="M0,0 L0,6 L7,3 z" fill="var(--next)" />
      </marker>
    </defs>
    {paths}
    {frame.transfers.map(t => {
      const a = peopleY.get(t.last.sender), b = peopleY.get(t.last.recipient);
      if (a == null || b == null) return null;
      const line = 'M93 ' + a + ' C4 ' + (a - 30) + ' 4 ' + (b + 30) + ' 93 ' + b;
      return <g key={t.key} onClick={() => choose(t.last.id)}>
        <path d={line} markerEnd={'url(#' + id + ')'} className="activity-transfer" vectorEffect="non-scaling-stroke" />
        {pulse && t.last.id === selected?.id && <path key={t.last.id} d={line} pathLength="1" className="activity-pulse" />}
      </g>;
    })}
  </svg>;
}
