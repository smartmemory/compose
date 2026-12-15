import React, { useState } from 'react';
import { ArrowRight, ChevronRight, CircleCheck, CirclePause, Search } from 'lucide-react';
import { count, matches, statuses } from './model.js';
import { State } from './Paths.jsx';
import SourceCite from '../components/first/shared/SourceCite.jsx';

export function Attention({ data, filter, go }) {
  const n = data.decisions?.length;
  const held = count(data.efforts, 'held');
  return (
    <div className="attention">
      <button onClick={() => go('review')}>
        <CircleCheck size={18} className={n === 0 ? 'done' : 'next'} />
        {n === 0
          ? 'No decisions waiting'
          : n == null
            ? 'Decisions unavailable'
            : n + ' awaiting your decision'}
        <ChevronRight />
      </button>
      <button onClick={() => filter('held')}>
        <CirclePause className="held" />
        {held} held {held === 1 ? 'effort' : 'efforts'}
        <ChevronRight />
      </button>
    </div>
  );
}

const states = ['done', 'moving', 'next', 'held', 'you', 'wait', 'unknown'];
export function Efforts({ data, compact = false, open, filter, state }) {
  const [query, search] = useState('');
  const results = data.efforts.filter(
    (e) => (compact || state === 'all' || e.state === state) && matches(query, e.name, e.id),
  );
  return (
    <section className="efforts">
      <div className="sectionHead">
        <h2>
          {compact ? 'Work in focus' : 'Efforts'}{' '}
          <span className="number">
            {compact && Math.min(5, results.length) + ' of '}
            {results.length}
          </span>
        </h2>
        {compact ? (
          <button className="ghost" onClick={() => filter('all')}>
            All work <ArrowRight />
          </button>
        ) : (
          <>
            <label className="field">
              <Search />
              <input
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder="Find an effort"
                aria-label="Find an effort"
              />
            </label>
            <select value={state} onChange={(e) => filter(e.target.value)} aria-label="Effort status">
              <option value="all">All states</option>
              {states
                .filter((s) => count(data.efforts, s))
                .map((s) => (
                  <option key={s} value={s}>
                    {statuses[s]}
                  </option>
                ))}
            </select>
          </>
        )}
      </div>
      <div className="legend">
        {states
          .filter((k) => results.some((e) => count(e.pieces, k)))
          .map((key) => (
            <span key={key}>
              <i className={key} />
              {statuses[key]}
            </span>
          ))}
      </div>
      {(compact ? results.slice(0, 5) : results).map((e) => (
        <EffortRow key={e.id} e={e} open={open} />
      ))}
      {!results.length && (
        <p>
          No matching efforts.{' '}
          <button
            className="ghost"
            onClick={() => {
              search('');
              filter('all');
            }}
          >
            Clear filters
          </button>
        </p>
      )}
    </section>
  );
}

function EffortRow({ e, open }) {
  const total = e.pieces.length;
  const groups = states.map((k) => ({ k, n: count(e.pieces, k) })).filter((g) => g.n);
  const keys = groups.map((g) => g.n + ' ' + statuses[g.k].toLowerCase()).join(', ');
  const held = count(e.pieces, 'held');
  const moving = count(e.pieces, 'moving');
  return (
    <button className="effort" onClick={() => open(e)} title={e.name + ' · ' + keys}>
      <span className="effortTitle">
        <strong>{e.name}</strong>
        <small>
          {held ? held + ' held step' + (held === 1 ? '' : 's') + ' · ' : ''}
          {moving} in progress
        </small>
      </span>
      <span className="progress">
        <span className="bar" role="img" aria-label={keys}>
          {groups.map(({ k, n }) => (
            <i className={k} key={k} style={{ flex: n }} />
          ))}
        </span>
        <small>
          {count(e.pieces, 'done')} of {total} done
        </small>
      </span>
      <ChevronRight />
    </button>
  );
}

export function EffortDetail({ e, open, choose, data }) {
  const [query, search] = useState('');
  const [state, setState] = useState('all');
  const pieces = e.pieces
    .filter((p) => (state === 'all' || p.state === state) && matches(query, p.name, p.text, p.id, p.unit))
    .sort(
      (a, b) =>
        ['you', 'held', 'moving', 'next', 'wait', 'done'].indexOf(a.state) -
        ['you', 'held', 'moving', 'next', 'wait', 'done'].indexOf(b.state),
    );
  const linked = data.edges.some((x) => e.pieces.some((p) => p.id === x.from));
  return (
    <>
      <h2>{e.name}</h2>
      <div className="pair">
        <State state={e.state} />
        {linked && (
          <button className="ghost" onClick={() => choose(e.id)}>
            See dependencies <ArrowRight />
          </button>
        )}
      </div>
      <div className="tools">
        <label className="field">
          <Search />
          <input
            value={query}
            aria-label="Find step"
            placeholder="Find step"
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="Step status" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="all">All steps ({e.pieces.length})</option>
          {states
            .filter((k) => count(e.pieces, k))
            .map((k) => (
              <option key={k} value={k}>
                {statuses[k]} ({count(e.pieces, k)})
              </option>
            ))}
        </select>
      </div>
      {pieces.map((p) => (
        <button className="itemLine" key={p.id} onClick={() => open(p, e)}>
          <State state={p.state} />
          <span>
            {p.name}
            <small>{p.text}</small>
          </span>
        </button>
      ))}
      {!pieces.length && <p>No matching steps.</p>}
    </>
  );
}

export function Detail({ p, e, open, data, plan, toggle }) {
  return (
    <>
      <State state={p.state} />
      <h2>{p.name}</h2>
      {/* COMP-OVERVIEW-1: the step's line shows its source on hover, focus or click (the Briefing's own citation reader). */}
      <p className="ov-plain">
        <SourceCite text={p.text} cites={p.cites} />
      </p>
      {p.state === 'next' && (
        <button className="outline" onClick={() => toggle(p.id)}>
          {plan.includes(p.id) ? 'Remove from draft' : 'Add to draft plan'}
        </button>
      )}
      <p className="muted">{e.name}</p>
      {['from', 'to'].map((k) => {
        const ids = data.edges.filter((x) => x[k] === p.id).map((x) => x[k === 'from' ? 'to' : 'from']);
        return (
          <section key={k}>
            <h3>{k === 'to' ? 'Prerequisites' : 'Unlocks'}</h3>
            {!ids.length && <p className="muted">None recorded</p>}
            {ids.map((id) => {
              const parent = data.efforts.find((y) => y.pieces.some((q) => q.id === id));
              const item = parent?.pieces.find((q) => q.id === id);
              return item ? (
                <button key={id} className="itemLine" onClick={() => open(item, parent)}>
                  <State state={item.state} />
                  <span>{item.name}</span>
                </button>
              ) : (
                <p key={id}>{id}</p>
              );
            })}
          </section>
        );
      })}
      <h3>Source references</h3>
      <code>{p.unit || p.id}</code>
      {p.cites.map((x) => (
        <code key={x}>{x}</code>
      ))}
    </>
  );
}
