import React, { useState } from 'react';
import { figureLine } from '../../../overview/figures.js';
import { stamp } from './model.js';
import { isOpen } from './schedule.js';
import { placement, waveTiming } from './waveScenario.js';

const scopes = { all: 'All open', active: 'Active plan', backlog: 'Backlog', target: 'One target',
  picked: 'Grooming selection', shortlist: 'Portfolio shortlist' };

// The saved ID is exact. A missing selection stays visible until explicitly changed.
export function WaveScope({ route, data, update }) {
  const selection = route.selection || 'active';
  const selected = selection === 'target' ? route.target ?? '' : '';
  const options = data.features.filter(row => isOpen(row) &&
    (!route.project || (row.project ?? data.project) === route.project));
  const missing = selected && !options.some(row => row.id === selected);
  return <>
    <label>Scope{' '}
      <select value={selection} onChange={e => update({ selection: e.target.value, target: '' })}>
        {Object.entries(scopes)
          .filter(([id]) => id !== 'shortlist' || route.ownerIds || selection === id)
          .filter(([id]) => id !== 'picked' || route.picks || selection === id)
          .map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <label className="ex-goal">Target{' '}
      <select value={selected} onChange={e => update({ selection: 'target', target: e.target.value })}>
        <option value="">Choose one target</option>
        {missing && <option value={selected}>{selected} · Unavailable</option>}
        {options.map(row => <option key={row.id} value={row.id}>{row.id} · {row.title}</option>)}
      </select>
    </label>
  </>;
}

export function Places({ title, value, set, optional }) {
  return <label>{title}{' '}
    <select value={value} onChange={e => set(e.target.value)}>
      {optional && <option value="">No additional limit</option>}
      {Array.from({ length: 32 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
    </select>
  </label>;
}

// A fleet reading can expire independently of the launch queue and quotas.
export function Evidence({ live }) {
  const { times, slots, checks } = live;
  const queue = checks?.stale ? 'Out of date · ' + stamp(checks.at)
    : live.reading?.at ? stamp(live.reading.at) : live.loading ? 'Checking…' : 'Unavailable';
  const reading = (value, issue) => value?.at
    ? [figureLine(value, stamp), issue].filter(Boolean).join(' · ')
    : issue || 'Unavailable';
  return <div className="ex-evidence" aria-label="Capacity evidence">
    <small><b>Launch checks</b> {queue}</small>
    <small><b>Fleet slots</b> {reading(times?.slots, slots?.gap)}</small>
    <small><b>Seat allowance</b> {reading(times?.seats, slots?.seatGap)}</small>
  </div>;
}

const duration = minutes => minutes == null ? 'Unknown' : minutes + ' min';
export function WaveChange({ current, proposed }) {
  const delta = proposed.waves.length - current.waves.length;
  const start = current.timing.elapsed, end = proposed.timing.elapsed;
  const count = delta === 0 ? 'Same wave count' : Math.abs(delta) + (delta < 0 ? ' fewer' : ' more') + (Math.abs(delta) === 1 ? ' wave' : ' waves');
  const time = start == null || end == null ? 'Duration unknown' : start === end ? 'Same time in waves'
    : Math.abs(end - start) + (end < start ? ' min shorter' : ' min longer');
  return <div role="status" className="ex-change">{count} · {time}</div>;
}

export function Timings({ result }) {
  const timing = result.timing ?? waveTiming(result);
  return <>
    <dl className="ex-times">
      <div><dt>Remaining work</dt><dd>{duration(timing.total)}</dd></div>
      <div><dt>Longest path by time</dt><dd>{duration(timing.longest)}</dd></div>
      <div><dt>Time in waves</dt><dd>{duration(timing.elapsed)}</dd></div>
    </dl>
    {timing.missing > 0 && <small className="rr-warn">{timing.missing} missing remaining {timing.missing === 1 ? 'estimate' : 'estimates'}</small>}
  </>;
}

// Show each tied edge once, even when the number of possible chains is large.
export function LongestPaths({ result }) {
  const { path } = result;
  if (!path.columns.length) return null;
  const parents = new Map();
  for (const edge of path.edges) if (edge.critical) {
    if (!parents.has(edge.to)) parents.set(edge.to, []);
    parents.get(edge.to).push(edge.from);
  }
  return <details className="ex-longest">
    <summary>{path.tied ? 'Tied longest paths' : 'Longest path'} by step count · {path.columns.length} dependency {path.columns.length === 1 ? 'stage' : 'stages'}</summary>
    <ol>{path.columns.map((rows, i) => <li key={i}>
      {rows.filter(row => path.critical.has(row.id)).map(row =>
        <span key={row.id}><b>{row.id}</b>{parents.has(row.id) && ' needs ' + parents.get(row.id).join(' + ')}</span>)}
    </li>)}</ol>
    <small>Longest by unfinished steps. A shared prerequisite counts once.</small>
  </details>;
}

// Delay explanations are built on demand, including every skipped wave.
export function WhyWave({ result, item }) {
  const [open, setOpen] = useState(false);
  const details = open && placement(result, item);
  return <details className="ex-why" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Why wave {item.wave} for {item.row.id}?</summary>
    {open && <>
      <p>{details.after.length ? 'Earliest wave ' + item.earliest + ' after ' + details.after.join(' + ') + '.'
        : 'No unfinished prerequisites.'}</p>
      {!details.delays.length && <small>Placed in the first possible wave.</small>}
      {details.delays.map(delay => <p key={delay.wave}>
        <b>Wave {delay.wave}</b> · {delay.winners.join(', ')} took precedence by {delay.preference}.
        {delay.limit && ' All ' + delay.limit + ' slots were taken.'}
        {!!delay.shared.length && ' Shared ' + delay.shared.join(', ') + '.'}
        <small>{delay.shared.length ? 'Separate the shared work or wait for it to finish.'
          : delay.limit === 'machine' ? 'Try more machine slots.' : 'Try more workers.'}</small>
      </p>)}
    </>}
  </details>;
}
