// Keep brief inspections inside Monitor. Return to the same list and patch,
// and never switch to a different lane if the open observation disappears.
import { usePanelDismiss } from '../../components/cockpit/useDismissable.js';
import { matchesWork } from './workSearch.js';
import React, { useLayoutEffect, useRef } from 'react';
import { ArrowLeft, History } from 'lucide-react';
import { RecordDetails } from './MonitorRecords.jsx';
import { projectName } from './brief.js';
import { BriefDetails } from './MonitorBrief.jsx';
import { RecordSearch, WorkList } from './ProjectRecords.jsx';
import { locateEvidence } from './productDirectory.js';
import { count, evidenceRows, landed, stamp, targetSeries } from './projectActivity.js';

function Results({ group, detail, day, inspect, replayDay }) {
  const targets = detail.series && targetSeries(group.rows).find(s => s.id === detail.series);
  const rows = evidenceRows(group, detail, day);
  const patch = detail.patch ? rows.filter(row => row.target === detail.patch) : rows;
  const list = patch.filter(row => matchesWork(row, detail.find));
  const show = (next, page) => inspect({ ...next, back: { ...detail, page, focus: next.key } });
  if (detail.series && !targets) return <p role="status">This target is no longer in the current reading.</p>;
  if (detail.patch && !targets?.versions.includes(detail.patch)) return <p role="status">
    Target {detail.patch} is no longer in this reading.{' '}
    <button type="button" onClick={() => inspect({ group: group.key, series: detail.series })}>See all versions</button>
  </p>;
  return <>
    {targets && <div className="pm-version">
      <strong>Target {targets.label}</strong>
      {targets.versions.length > 1 && <select aria-label="Target version" value={detail.patch ?? ''}
        onChange={e => inspect({ ...detail, patch: e.target.value, find: '', page: 0, focus: null })}>
        <option value="">All versions</option>
        {targets.versions.map(version => <option key={version}>{version}</option>)}
      </select>}
      <small>Planned target only. This does not confirm a release.</small>
    </div>}
    <RecordSearch total={patch.length} value={detail.find} label="Find in these records"
      placeholder="Find by title, ID, feature or lane" change={find => inspect({ ...detail, find, page: 0, focus: null })} />
    <div className="pm-results">
      <p role="status">{day && day.title + ' · '}{detail.status && detail.status + ' · '}
        {count(list.length, detail.landings ? 'landing' : 'record')}</p>
      {day && replayDay && <button type="button" data-focus="project-replay" onClick={() => replayDay(day)}>
        <History aria-hidden="true" /> Replay workspace activity
      </button>}
    </div>
    {list.length > 0 && <WorkList inspect={show} key={JSON.stringify([detail.patch, detail.find])} start={detail.page}
      onPage={day && replayDay ? page => inspect({ ...detail, page, focus: null }) : undefined}
      entries={list.map(row => ({ group, row }))} />}
  </>;
}

function LandingDate({ row, asOf }) {
  if (row.status !== 'landed' || landed(row)) return null;
  const at = Date.parse(row.unit.landedAt);
  return <p className="pm-when">{at <= asOf ?
    'Landed ' + new Date(at).toLocaleDateString('en-US', { dateStyle: 'medium' }) + ' · Outside this period' :
    'The queue has no confirmed landing time.'}</p>;
}

function groupTitle(group, row) {
  if (!group) return 'Group unavailable';
  if (row?.suggested || group.project === 'Unassigned' || (row?.feature && row.feature.project === row.feature.product)) return projectName(group);
  return group.product + ' / ' + group.project;
}

export function Evidence({ groups, detail, replayDay, inspect, data, open, change, asOf, renderHold, decide, brief, read, selection }) {
  const ref = usePanelDismiss(true, () => ref.current.close());
  const returning = useRef(detail.returning);
  const { group, row, day } = locateEvidence(groups, detail);
  const close = () => inspect(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    const replay = dialog.querySelector('[data-focus="project-replay"]');
    if (returning.current && replay) {
      returning.current = false;
      replay.focus();
    } else if (detail.focus) {
      const button = [...dialog.querySelectorAll('.pm-row')].find(el => el.dataset.record === detail.focus);
      (button ?? dialog.querySelector('.pm-exit')).focus();
    } else if (detail.key) {
      dialog.scrollTop = 0;
      dialog.querySelector('h2').focus({ preventScroll: true });
    }
  }, [detail, !!day]);
  const dismiss = () => {
    // The original trigger can have moved into another group during a read.
    if (document.activeElement === document.body || ref.current.contains(document.activeElement)) {
      const panel = ref.current.closest('.pm');
      const source = detail.back ?? detail;
      const mark = source.day != null && [...panel.querySelectorAll('[data-mark]')]
        .find(button => button.dataset.mark === JSON.stringify([source.group, source.day]));
      const origin = mark || [...panel.querySelectorAll('.pm-row[data-record]')]
        .find(button => !ref.current.contains(button) && button.dataset.record === detail.key);
      (origin ?? panel.querySelector('.pm-top [aria-pressed="true"]'))?.focus();
    }
    close();
  };
  return <dialog ref={ref} className="pm-detail" aria-label="Monitor evidence" onClose={dismiss}>
    <button className="pm-exit" type="button" onClick={() => ref.current.close()}>Close ×</button>
    {detail.back && <button type="button" onClick={() => inspect(detail.back)}><ArrowLeft /> Back to records</button>}
    {detail.brief ? <BriefDetails {...{ brief, detail, inspect, read, selection }} /> :
      <h2 tabIndex={-1}>{groupTitle(group, row)}</h2>}
    {row && <>
      <p>Current state · {row.status}{row.target && ' · Target ' + row.target}{row.unit.authorModel && ' · Model ' + row.unit.authorModel}</p>
      <LandingDate {...{ row, asOf }} />
      <small>{row.suggested ? 'Suggested by work ID' : row.feature ? 'Linked to roadmap' : 'Queue record'} · {row.events.length ? 'Last in range ' : 'Ready '}{stamp(row.latest)}</small>
      <RecordDetails popup {...{ row, data, renderHold }} decide={decide && ((...args) => { close(); decide(...args); })}
        open={(...args) => { close(); open(...args); }} change={patch => { close(); change(patch); }} />
      {row.feature?.title && row.feature.title !== row.unit.title && <details className="pm-feature">
        <summary>Roadmap description · {row.feature.code || row.feature.id}</summary>
        <p>{row.feature.title}</p>
      </details>}
    </>}
    {group && !row && (detail.day == null || day) && <Results {...{ group, detail, day, inspect, replayDay }} />}
    {!detail.brief && (!group || (detail.day != null && !day)) && <p>This selection is no longer in the current reading.</p>}
  </dialog>;
}
