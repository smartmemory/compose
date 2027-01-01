// One project in the shared date range. Project activity stays independent
// of the release lens, which compares only explicitly assigned work.
import React, { useMemo } from 'react';
import { ChevronRight, CirclePause, Layers, Boxes, Workflow, Inbox } from 'lucide-react';
import { labels } from './profile.js';
import { moveTimelineFocus } from './MonitorCharts.jsx';
import { count, landed, openStates, sum, targetSeries } from './projectActivity.js';

const nameOf = day => day.title + ' · ' + day.mix.map((v, i) => labels[i] + ' ' + v).join(' · ');
const hour = 3_600_000;

function tick(day, index, buckets) {
  const hourly = day.until - day.from <= hour;
  const every = hourly ? 4 : buckets > 14 ? 4 : buckets > 7 ? 2 : 1;
  if ((index % every || index > buckets - every) && index !== buckets - 1) return '';
  const time = new Date(day.from);
  return hourly ? String(time.getHours()).padStart(2, '0') : time.getDate();
}

function Skyline({ group, inspect, cursor, point }) {
  const { project, rows, days } = group;
  const peak = Math.max(...days.map(day => sum(day.mix)));
  const focus = days.find(day => day.from === cursor);
  const mix = focus?.mix ?? days.flatMap(day => day.mix);
  const span = days[0].until - days[0].from <= hour ? '1d' : days.length + 'd';
  const total = rows.filter(landed).length;
  return <div className="pm-signal">
    <div className="pm-rate">
      <span>{focus ? focus.label + ' · ' : ''}{count(sum(mix), 'event')}</span>
      <button type="button" onClick={() => inspect({ group: group.key, landings: true })}
        aria-label={project + ' · ' + count(total, 'landing') + ' in this period'}>
        {count(total, 'landing')} · {span} <ChevronRight /></button>
    </div>
    <div className="pm-scale">
      <small aria-label={'Peak ' + count(peak, 'event')}>{peak}</small>
      <div className="pm-sky" role="group" aria-label={project + ' activity'} onKeyDown={moveTimelineFocus}
        onPointerLeave={() => point(null)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) point(null); }}>
        {days.map((day, i) => <button key={day.from} type="button" aria-label={nameOf(day)} title={nameOf(day)}
          onFocus={() => point(day.from)} onPointerEnter={() => point(day.from)}
          tabIndex={(focus ? focus === day : i === days.length - 1) ? 0 : -1}
          data-mark={JSON.stringify([group.key, day.from])} data-current={focus === day || undefined}
          onClick={() => inspect({ group: group.key, day: day.from })}>
          <span className="pm-stack" style={{ height: (sum(day.mix) / (peak || 1) * 74) + '%' }}>
            {day.mix.map((v, j) => v > 0 && <i key={j} style={{ flex: v, background: 'var(--m' + j + ')' }} />)}
          </span>
          <small>{tick(day, i, days.length)}</small>
        </button>)}
      </div>
    </div>
  </div>;
}

function Identity({ group: g, inspect }) {
  const Icon = g.project === 'Core' ? Boxes : g.project === 'Studio' ? Layers : g.project === 'Unassigned' ? Inbox : Workflow;
  const states = openStates(g.rows);
  const source = [...new Set(g.rows.map(r => r.unit.sourceVersion).filter(Boolean))];
  const see = id => {
    const rows = g.rows.filter(r => r.status === id);
    inspect({ group: g.key, ...(rows.length === 1 ? { key: rows[0].key } : { status: id }) });
  };
  return <div className="pm-project">
    <div className="pm-id"><Icon aria-hidden="true" />
      <h3>{g.project}{g.suggested && <sup title="Suggested by work ID">*</sup>}</h3>
      {g.project !== g.product && <small>{g.product}</small>}
    </div>
    <p>{g.purpose}{source.length === 1 && ' · Source ' + source[0]}</p>
    <div className="pm-signals">
      {states.slice(0, 4).map(({ id, text }) => <button type="button" key={id} data-state={id} onClick={() => see(id)}>
        {['held', 'blocked'].includes(id) && <CirclePause />}{text}
      </button>)}
      {states.length > 4 && <button type="button" onClick={() => inspect({ group: g.key })}>More states</button>}
      {!states.length && <small>{g.rows.every(r => r.status === 'landed') ? 'All records now landed' : 'No open states reported'}</small>}
    </div>
  </div>;
}

function Targets({ series, group, inspect, landscape, active, set }) {
  const pick = active == null ? series[0] : series.find(t => t.id === active);
  const open = id => inspect({ group: group.key, series: id });
  if (!landscape && series.length <= 3) return <div className="pm-release-links">
    <small>Target</small>
    {series.map(t => <button key={t.id} type="button" onClick={() => open(t.id)}>
      {t.label} · {t.items.length} <ChevronRight /></button>)}
  </div>;
  if (!pick) return <div className="pm-releases" role="status">
    Target {active} is no longer available. <button type="button" onClick={() => set(null)}>See current targets</button>
  </div>;
  return <div className="pm-releases">
    <div className="pm-choice" role="group" aria-label="Target release">
      {series.length > 3 ? <select aria-label="Target release" value={pick.id} onChange={e => set(e.target.value)}>
        {series.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select> : series.length === 1 ? <strong>Target {pick.label}</strong> :
        series.map(t => <button key={t.id} type="button" aria-pressed={t.id === pick.id}
          onClick={() => set(t.id)}>{t.label}</button>)}
      <button type="button" onClick={() => open(pick.id)}>View details <ChevronRight /></button>
    </div>
    <small aria-live="polite">{count(pick.items.length, 'record')} · {pick.items.filter(landed).length} landed in this period</small>
  </div>;
}

export function ProjectCard({ group, inspect, layout, cursor, point, active, set, children }) {
  const series = useMemo(() => targetSeries(group.rows), [group.rows]);
  const landscape = layout === 'landscape';
  return <div className="pm-card" role="group" aria-label={group.product + ' / ' + group.project}>
    <Identity {...{ group, inspect }} />
    {!!series.length && <Targets {...{ series, group, inspect, landscape, active, set }} />}
    <Skyline {...{ group, inspect, cursor, point }} />
    {children}
  </div>;
}
