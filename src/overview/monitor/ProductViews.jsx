// Compare projects in one interval. The work table is a different presentation
// of the same selected rows. Keep all project groups in normal reading order.
import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { labels } from './profile.js';
import { MonitorBrief } from './MonitorBrief.jsx';
import { ProjectCard } from './ProjectCard.jsx';
import { Work, WorkList } from './ProjectRecords.jsx';
import { count, stamp } from './projectActivity.js';
export { Evidence } from './ProjectEvidence.jsx';

const latest = (a, b) => b.latest - a.latest || a.key.localeCompare(b.key);

function Recent({ group, inspect }) {
  const { rows, key } = group;
  return <div className="pm-recent">
    <div><small>Last update · {stamp(rows[0].latest)}</small>
      {rows.length > 2 && <button type="button" onClick={() => inspect({ group: key })}>
        {count(rows.length, 'record')} <ChevronRight /></button>}
    </div>
    {rows.slice(0, rows.length > 2 ? 1 : 2).map(row => <Work key={row.key} {...{ row, group, inspect }} />)}
  </div>;
}

function windowTitle(buckets) {
  if (!buckets?.length) return '';
  const date = value => new Date(value).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
  const first = date(buckets[0].from);
  const last = date(buckets.at(-1).from);
  return first === last ? first : first + ' to ' + last;
}

// The address holds the page and the order, so a way back lands on the same rows.
const tablePlace = (selection, update) => ({
  page: selection.listPage ?? 0,
  sort: selection.listSort === 'state',
  set: ({ page, sort }) => update({ listPage: page || null, listSort: sort ? 'state' : null }),
});

export function ProductViews({ groups, layout, inspect, selection, period, update, brief, read, savedChoices }) {
  const [cursor, point] = useState(null);
  const [choices, pick] = useState(savedChoices ?? {});
  const table = layout === 'command';
  const total = groups.reduce((n, g) => n + g.rows.length, 0);
  const targets = groups.reduce((n, g) => n + g.rows.filter(r => r.target).length, 0);
  const readyOnly = groups.reduce((n, g) => n + g.rows.filter(r => !r.events.length).length, 0);
  const range = windowTitle(period ?? groups[0]?.days);
  return <>
    <div className="pm-summary">
      <b>{count(total, 'record')}{selection.status && ' · ' + selection.status}</b>
      <span>· {count(groups.length, 'group')}{range && ' · ' + range}</span>
      {!!total && brief && <MonitorBrief {...{ brief, inspect, read }} />}
      {!table && !!total && <div className="pm-key" role="group" aria-label="Project chart legend">
        {labels.map((l, i) => <span key={l}><i style={{ background: 'var(--m' + i + ')' }} />{l}</span>)}
      </div>}
    </div>
    {!total ? <p>No matching records in this period. {(selection.status || selection.product) &&
      <button type="button" onClick={() => update({ product: '', status: '' })}>All products and states</button>}</p> :
      table ? <WorkList table place={tablePlace(selection, update)} inspect={next => inspect(next)} entries={groups.flatMap(group =>
        group.rows.map(row => ({ group, row }))).sort((a, b) => latest(a.row, b.row))} /> :
      <div className={'pm-grid pm-' + layout}>{groups.map(group =>
        <ProjectCard key={group.key} {...{ group, layout, cursor, point }} active={choices[group.key]}
          set={id => pick(values => ({ ...values, [group.key]: id }))}
          inspect={detail => inspect(detail.day == null ? detail : { ...detail, choices })}>
          <Recent {...{ group, inspect }} />
        </ProjectCard>)}</div>}
    {!!total && <small className="pm-coverage">
      {targets === 0 ? 'No work record names a release. Planned versions are under Releases.' : targets < total ? count(total - targets, 'record') + ' without a release target.' : 'All records have a target.'}
      {' '}States are current. Landings count events in the selected period.
      {!!readyOnly && ' ' + count(readyOnly, 'ready record') + ' without a milestone in this period.'}
    </small>}
  </>;
}
