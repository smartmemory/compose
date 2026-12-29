// Read execution evidence only while the inspector is open. A launch or a
// checkout does not establish a deployment, an active session or a merge.
import React, { useState } from 'react';
import { Bot, ChevronDown, GitBranch, Layers, Monitor, RefreshCw } from 'lucide-react';
import { useRead, useWorkspaceRead } from '../components/roadmap/reader/useReader.js';
import { isRemoteMode } from '../lib/wsUrl.js';
import { durationOf, durationText, executionFor, jobKey, selectedWorkflow } from './taskExecution.js';
import './task-execution.css';

const when = at => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
const state = { running: 'Running at check', queued: 'Queued', dequeued: 'Left queue', refused: 'Refused',
  requested: 'Requested', failed: 'Failed', ended: 'Ended' };

export function TaskExecution({ task, effort, workspace }) {
  const scope = selectedWorkflow(task, effort);
  if (!scope || !workspace || isRemoteMode()) return null;
  return <Inspector key={JSON.stringify([workspace, scope])} {...{ scope, workspace }} />;
}

function Inspector({ scope, workspace }) {
  const [open, toggle] = useState(false);
  const [revision, refresh] = useState(0);
  const [pinned, pin] = useState(null);
  return <section className="execution" aria-label="Task execution">
    <button type="button" className="execution-toggle" aria-expanded={open} onClick={() => toggle(!open)}>
      <Layers aria-hidden="true" /> Inspect execution <ChevronDown aria-hidden="true" />
    </button>
    {open && <>
      <div className="execution-heading">
        <b>{scope.wave} · {scope.step}</b>
        <button type="button" onClick={() => refresh(n => n + 1)} aria-label="Refresh execution"><RefreshCw /></button>
      </div>
      <Reading key={revision} {...{ scope, workspace, pinned, pin }} />
    </>}
  </section>;
}

function Reading({ scope, workspace, pinned, pin }) {
  const source = useRead(workspace, '');
  const cut = source.data?.workspace === workspace && source.data.cut;
  const report = useWorkspaceRead(workspace, cut ? '/api/units/' + encodeURIComponent(scope.unit) +
    '/activity?cut=' + encodeURIComponent(cut) : null);
  if (source.error || report.error || source.none || report.none || (source.data && !cut))
    return <p className="caution" role="alert">Execution could not be read for this project. Refresh execution to try again.</p>;
  if (!source.data || !report.data) return <p role="status">Reading verified jobs…</p>;
  const reading = executionFor(workspace, scope, source.data, report.data);
  if (reading.error) return <p className="caution" role="alert">{reading.error}</p>;
  const { rows, readAt, partial, stale, chosen } = reading;
  const picked = rows.find(r => jobKey(r) === (pinned ?? chosen));
  return <>
    <small>Checked · <time dateTime={readAt}>{when(readAt)}</time>{stale && ' · Older records'}</small>
    {partial && <p className="caution">Some project activity could not be verified.</p>}
    {!rows.length && <p role="status">No verified job for this run and step.</p>}
    {pinned && !picked && <p role="status">The selected job is no longer verified. No other job was opened.</p>}
    {!pinned && !picked && rows.length > 0 && <p role="status">
      {scope.recorded ? 'No single job matches the recorded result.' : 'No result is recorded yet.'} Choose a job to inspect.
    </p>}
    {!!rows.length && <Attempts {...{ rows, picked, pin }} />}
    {picked && <Job row={picked} linked={jobKey(picked) === chosen} />}
  </>;
}

function Attempts({ rows, picked, pin }) {
  const longest = rows.reduce((n, r) => Math.max(n, durationOf(r) ?? 0), 0);
  return <div role="group" aria-label="Verified attempts" className="execution-bars">
    {rows.map(row => {
      const duration = durationOf(row);
      return <button type="button" key={jobKey(row)} aria-pressed={row === picked} data-result={row.state}
        onClick={() => pin(jobKey(row))}>
        <span>Attempt {row.attempt}{row.retry ? ' · Retry ' + row.retry : ''}</span>
        <b>{state[row.state] ?? 'Unconfirmed'}</b>
        <small>{durationText(duration)}</small>
        {duration && <i aria-hidden="true" style={{ width: 100 * duration / longest + '%' }} />}
      </button>;
    })}
  </div>;
}

function Job({ row, linked }) {
  const p = row.placement ?? {};
  return <div className="execution-job" role="region" aria-label="Job evidence">
    <b>Viewing attempt {row.attempt}{row.retry ? ' · Retry ' + row.retry : ''}</b>
    <small>{linked ? 'Recorded result' : 'Job observation'} · {when(row.at)}{!row.fresh && ' · Last known'}</small>
    <b>{row.project} / {row.feature}</b>
    <dl>
      <dt><Layers /> Lane</dt><dd>{p.lane ?? 'Not recorded'}</dd>
      <dt><Bot /> Agent</dt><dd>{[p.engine, p.model].filter(Boolean).join(' · ') || 'Not recorded'}</dd>
      <dt>Session</dt><dd>{p.session ?? 'Not recorded'}</dd>
      <dt><Monitor /> Machine</dt><dd>{p.host ?? 'Not recorded'}</dd>
    </dl>
    <h4><GitBranch /> Checkout history</h4>
    {row.checkouts?.places?.length ? row.checkouts.places.map((place, index) =>
      <div className="execution-place" key={index}>
        <b>{place.folder}</b> · {place.branch ?? 'Branch unknown'}
        <small>Last record · {place.last} · {when(place.at)}</small>
        {place.head && <small>Initial revision · {place.head.slice(0, 12)}</small>}
      </div>) : <small>No confirmed checkout for this start.</small>}
    {!!row.checkouts?.more && <small>{row.checkouts.more} earlier checkouts omitted.</small>}
    <details>
      <summary>Job and source</summary>
      <div>Job · {row.job}</div>
      <div>Run · {row.run}</div>
      <div>Step · {row.step}</div>
      {p.startedAt && <div>Started · {when(p.startedAt)}</div>}
      {p.finishedAt && <div>Result · {when(p.finishedAt)}</div>}
      {row.checkouts?.places.filter(place => place.head).map((place, i) =>
        <div key={i}>{place.folder} · Initial revision <code>{place.head}</code></div>)}
      <div>Source · {row.evidence}</div>
      <div>A job result does not confirm a merge.</div>
    </details>
  </div>;
}
