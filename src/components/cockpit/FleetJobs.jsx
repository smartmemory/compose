import React, { useEffect, useRef, useState } from 'react';
import { EntityLink, CopyText, useLoad } from '@cadence/ui';
import { fmtAge } from './fleetLogic.js';
import JobFacts from './JobFacts.jsx';

/**
 * FleetJobs — the Fleet room's jobs (COMP-ROOM-FLEET, A08-G4). Cadence's job reading as `@cadence/ui`'s JobsPanel shows it (states,
 * count filters, trouble first, session scope, selection), and under each open job what it is: start, unit, folder, branch, joined
 * by job and session from GET /api/fleet (`fleet`, the page's one shared poll). Each job is one row. Cadence's own panel has no
 * place for these facts, which is why this card is Compose's.
 */
const REFRESH = 30_000;
const STATES = ['dead-open', 'stalled', 'alive', 'unknown', 'done'];
const TONE = { 'dead-open': '--destructive', stalled: '--warning', alive: '--success', unknown: '--muted-foreground', done: '--muted-foreground' };
const age = (ms) => fmtAge(ms / 1000);

/** The open jobs of the last fleet reading by session and id; null while there is none. */
export function fleetJobIndex(fleet) {
  const rows = fleet?.data?.sources?.sm_status?.value?.jobs?.value;
  return Array.isArray(rows) ? new Map(rows.map((j) => [`${j.session}/${j.id}`, j])) : null;
}

function Row({ j, selected, facts, read }) {
  const ref = useRef(null);
  useEffect(() => { if (selected) ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [selected]);
  return (
    <li ref={ref} className={`cb-row${selected ? ' cb-row--selected' : ''}`} data-job={j.id} data-state={j.state} aria-current={selected ? 'true' : undefined}>
      <span className="cb-chip cb-mono" style={{ '--cb-chip': `hsl(var(${TONE[j.state] ?? '--muted-foreground'}))` }}>{j.state}</span>{' '}
      <EntityLink target={{ kind: 'job', id: j.id }} className="cb-code" title={`show job ${j.id}`}>{j.label ?? j.id}</EntityLink>
      <span className="cb-num cb-muted">
        {selected && j.label && j.label !== j.id ? ` · ID ${j.id}` : ''}
        {j.session && <>{' · '}<EntityLink target={{ kind: 'session', name: j.session }}>{j.session}</EntityLink></>}
        {j.workKind ? ` · ${j.workKind}` : ''}
        {j.ageMs != null ? ` · ${j.state === 'done' ? 'ran' : 'up'} ${age(j.ageMs)}` : ''}
        {j.logAgeMs != null ? ` · log ${age(j.logAgeMs)} ago` : ''}
        {j.outcome ? ` · ${j.outcome === 'stopped' ? 'stopped by a person' : j.outcome}` : ''}
        {j.pid != null ? ` · pid ${j.pid}` : ''}
      </span>
      {j.state !== 'done' && (read
        ? <JobFacts job={facts ?? j} startedAt={j.startedAt ?? facts?.startedAt} />
        : <div className="cb-num cb-small cb-muted">Unit, folder and branch not read yet</div>)}
      {j.logPath && <div className="cb-num cb-small cb-muted" data-job-log>log <CopyText value={j.logPath} className="cb-small" /></div>}
    </li>
  );
}

function Card({ count, errors = [], children }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="cb-panel" data-testid="fleet-jobs">
      <header className="cb-panel__head">
        <div className="cb-panel__title"><button type="button" className="cb-panel__toggle" aria-expanded={open} title={open ? 'collapse' : 'expand'} onClick={() => setOpen(!open)}><h2>Jobs</h2></button><span className="cb-num">{count ?? '…'}</span></div>
        <span className="cb-label cb-panel__hint">red: died without a done row; amber: log quiet over 30 min</span>
      </header>
      {open && errors.length > 0 && <div className="cb-errors" role="alert"><span className="cb-label">source errors</span><ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      {open && children}
    </section>
  );
}

export default function FleetJobs({ selected, session, fleet, onClear }) {
  const [only, setOnly] = useState(null);
  const [all, setAll] = useState(false);
  const { data, error } = useLoad(async (c) => (typeof c.getJobs === 'function' ? c.getJobs() : null), [], REFRESH);
  if (data === null) return <Card count={0}><p className="cb-empty">Jobs are not available in this host.</p></Card>;
  if (!data) return <Card errors={error ? [error] : []}>{!error && <p className="cb-empty cb-loading">loading jobs…</p>}</Card>;

  // a list that could not be read is not an empty one: no zeros and no "no open jobs"
  if (!data.jobs.length && data.errors?.length) return <Card errors={[error, ...data.errors].filter(Boolean)}><p className="cb-empty">The jobs are unknown until the list can be read.</p></Card>;

  const index = fleetJobIndex(fleet);
  const rows = data.jobs.filter((j) => (!session || j.session === session) && (!only || j.state === only));
  // Older links use labels. Resolve across the entire reading, before any local filter.
  const ids = selected ? data.jobs.filter((j) => j.id === selected) : [];
  const matches = !selected || ids.length ? ids : data.jobs.filter((j) => j.label === selected);
  const target = matches.length === 1 ? matches[0] : null;
  const lead = (j) => Boolean(only) || j.state === 'dead-open' || j.state === 'stalled' || j === target;
  const front = rows.filter(lead);
  const rest = rows.filter((j) => !lead(j));
  const row = (j) => <Row key={`${j.session}/${j.id}/${j.startedAt}`} j={j} selected={j === target} facts={index?.get(`${j.session}/${j.id}`)} read={Boolean(index)} />;
  const c = data.counts;
  return (
    <Card count={c.alive + c.stalled + c['dead-open'] + c.unknown} errors={[error, ...(data.errors ?? [])].filter(Boolean)}>
      <div className="cb-row cb-counts" data-job-counts="">
        {STATES.map((s, i) => (
          <React.Fragment key={s}>{i > 0 && ' · '}
            <button type="button" className="cb-link" aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}>{c[s]} {s}</button>
          </React.Fragment>
        ))}
      </div>
      {selected && !target && <div className="cb-row" role="status">{matches.length ? 'Several jobs match. Select a job by ID.' : 'Selected job is outside this reading.'}</div>}
      {target && !rows.includes(target) && <div className="cb-row" role="status">Selected job hidden by filters. {only && <button type="button" className="cb-link" onClick={() => setOnly(null)}>Clear state</button>}</div>}
      {data.capped && <div className="cb-row cb-muted" data-job-capped>older history not read (capped)</div>}
      {session && <div className="cb-row cb-small" data-job-scope>showing {rows.length} job{rows.length === 1 ? '' : 's'} of session {session} · <button type="button" className="cb-link" onClick={onClear}>clear</button></div>}
      {rows.length === 0
        ? <p className="cb-empty">{only || session ? 'No jobs match this filter.' : 'No open jobs and none done in 24 h.'}</p>
        : <>
          <ul className="cb-rows">{front.map(row)}</ul>
          {rest.length > 0 && <button type="button" className="cb-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'hide others' : `show all (${rest.length} more)`}</button>}
          {all && <ul className="cb-rows">{rest.map(row)}</ul>}
        </>}
    </Card>
  );
}
