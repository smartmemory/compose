import React, { useEffect, useRef, useState } from 'react';
import { EntityLink, CopyText, useLoad } from '@cadence/ui';
import { fmtAge } from './fleetLogic.js';
import JobFacts from './JobFacts.jsx';
import { useSeatJobs, narrowToSeat, SeatScopeLine } from './fleetSeatJobs.jsx';
import { useSessionName, narrowToSession, SessionScopeLine } from './fleetSessionJobs.jsx';

/**
 * FleetJobs — the Fleet room's jobs (COMP-ROOM-FLEET, A08-G4). Cadence's job reading as `@cadence/ui`'s JobsPanel shows it (states,
 * count filters, trouble first, session scope, selection), and under each open job what it is: start, unit, folder, branch, joined
 * by job and session from GET /api/fleet (`fleet`, the page's one shared poll). Each job is one row. Cadence's own panel has no
 * place for these facts, which is why this card is Compose's. Under a selected seat it lists that seat's open jobs (fleetSeatJobs.jsx);
 * under a selected session, that session's jobs and their totals (fleetSessionJobs.jsx).
 */
const REFRESH = 30_000;
const STATES = ['dead-open', 'stalled', 'alive', 'unknown', 'done'];
const TONE = { 'dead-open': '--destructive', stalled: '--warning', alive: '--success', unknown: '--muted-foreground', done: '--muted-foreground' };
const age = (ms) => fmtAge(ms / 1000);

const jobKey = job => JSON.stringify([job.session, job.id]);

// Cadence and Fleet poll separately. Session and label are reused on restart.
// Do not display another launch's unit or offer its folder as a link.
function sameLaunch(job, facts) {
  if (!facts || !job.session || !job.id || job.markBad || facts.markBad) return false;
  const attempt = facts.scope?.attempt === 'not recorded' ? null : facts.scope?.attempt;
  const marks = [facts.mark, attempt, job.mark].filter(Boolean);
  if (new Set(marks).size > 1) return false;
  if (job.pid != null && facts.pid != null && job.pid !== facts.pid) return false;
  // One launch id on both sides names the launch. Their start times are two records' own clock readings (the launch
  // record's, then the registry row's), so they decide only where a side has no id.
  if (job.mark && (facts.mark || attempt)) return true;
  return Boolean(job.startedAt && facts.startedAt) && Date.parse(job.startedAt) === Date.parse(facts.startedAt);
}

/** The open jobs of the last fleet reading by session and id; null while there is none. */
export function fleetJobIndex(fleet) {
  const rows = fleet?.data?.sources?.sm_status?.value?.jobs?.value;
  if (!Array.isArray(rows)) return null;
  const byJob = new Map();
  for (const facts of rows) {
    const key = jobKey(facts);
    byJob.set(key, byJob.has(key) ? null : facts);
  }
  return byJob;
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

function Card({ count, label, errors = [], children }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="cb-panel" data-testid="fleet-jobs">
      <header className="cb-panel__head">
        <div className="cb-panel__title"><button type="button" className="cb-panel__toggle" aria-expanded={open} title={open ? 'collapse' : 'expand'} onClick={() => setOpen(!open)}><h2>Jobs</h2></button><span className="cb-num">{count ?? '…'}</span>
          {label && <span className="cb-small" data-job-totals>{label}</span>}</div>
        <span className="cb-label cb-panel__hint">red: died without a done row; amber: log quiet over 30 min</span>
      </header>
      {open && errors.length > 0 && <div className="cb-errors" role="alert"><span className="cb-label">source errors</span><ul>{errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      {open && children}
    </section>
  );
}

export default function FleetJobs({ selected, session, seat, fleet, onClear }) {
  const [choice, setChoice] = useState(null);
  const scope = JSON.stringify([session, seat]);
  const only = choice?.scope === scope ? choice.state : null;
  const setOnly = state => setChoice({ scope, state });
  const [all, setAll] = useState(false);
  const { data, error } = useLoad(async (c) => (typeof c.getJobs === 'function' ? c.getJobs() : null), [], REFRESH);
  const onSeat = useSeatJobs(seat, REFRESH);
  const name = useSessionName(session, REFRESH);
  if (data === null) return <Card count={0}><p className="cb-empty">Jobs are not available in this host.</p></Card>;
  if (!data) return <Card errors={error ? [error] : []}>{!error && <p className="cb-empty cb-loading">loading jobs…</p>}</Card>;

  // a list that could not be read is not an empty one: no zeros and no "no open jobs"
  if (!data.jobs.length && data.errors?.length) return <Card errors={[error, ...data.errors].filter(Boolean)}><p className="cb-empty">The jobs are unknown until the list can be read.</p></Card>;

  // a seat whose jobs are not known shows none of anybody's, and no zeros
  if (seat && (!onSeat.scope || error)) {
    return <Card errors={[error, onSeat.error].filter(Boolean)}><p className="cb-empty">{onSeat.pending ? 'loading the jobs of this seat…' : 'The jobs of this seat are unknown until the seat list can be read.'}</p></Card>;
  }

  const index = fleetJobIndex(fleet);
  const narrowed = seat ? narrowToSeat(data.jobs, onSeat.scope) : null;
  const inSession = session ? narrowToSession(data.jobs, session) : null;
  const label = seat ? 'Verified on ' + seat : name.shared ? 'Combined for ' + session : name.unread ? 'Recorded under ' + session : null;
  const filter = name.pending || (narrowed && only === 'done') ? null : only;
  const rows = (narrowed?.rows ?? inSession?.rows ?? data.jobs).filter((j) => !filter || j.state === filter);
  // Older links use labels. Resolve across the entire reading, before any local filter.
  const ids = selected ? data.jobs.filter((j) => j.id === selected) : [];
  const matches = !selected || ids.length ? ids : data.jobs.filter((j) => j.label === selected);
  const target = matches.length === 1 ? matches[0] : null;
  const lead = (j) => Boolean(filter) || j.state === 'dead-open' || j.state === 'stalled' || j === target;
  const front = rows.filter(lead);
  const rest = rows.filter((j) => !lead(j));
  const row = (j) => {
    const facts = index?.get(jobKey(j));
    return <Row key={JSON.stringify([j.session, j.id, j.startedAt])} j={j} selected={j === target}
      facts={sameLaunch(j, facts) ? facts : null} read={Boolean(index)} />;
  };
  const c = narrowed?.counts ?? inSession?.counts ?? data.counts;
  const none = narrowed?.uncertain || narrowed?.missing ? 'No verified jobs in this reading.' : narrowed?.partial ? 'None found in the part that was read.' : 'No open jobs on this seat.';
  return (
    <Card label={label} count={name.pending ? undefined : c.alive + c.stalled + c['dead-open'] + c.unknown} errors={[error, onSeat.error, ...(data.errors ?? [])].filter(Boolean)}>
      {!name.pending && <div className="cb-row cb-counts" data-job-counts="">
        {STATES.filter((s) => !seat || s !== 'done').map((s, i) => (
          <React.Fragment key={s}>{i > 0 && ' · '}
            <button type="button" className="cb-link" aria-pressed={filter === s} onClick={() => setOnly(filter === s ? null : s)}>{c[s]} {s}</button>
          </React.Fragment>
        ))}
      </div>}
      {selected && !target && <div className="cb-row" role="status">{matches.length ? 'Several jobs match. Select a job by ID.' : 'Selected job is outside this reading.'}</div>}
      {target && !rows.includes(target) && <div className="cb-row" role="status">Selected job hidden by filters. {filter && <button type="button" className="cb-link" onClick={() => setOnly(null)}>Clear state</button>}</div>}
      {data.capped && <div className="cb-row cb-muted" data-job-capped>older history not read (capped)</div>}
      {session && <SessionScopeLine session={session} shown={rows.length} name={name} onClear={onClear} />}
      {narrowed && <SeatScopeLine seat={seat} shown={rows.length} narrowed={narrowed} onClear={onClear} />}
      {rows.length === 0
        ? <p className="cb-empty">{filter || session ? 'No jobs match this filter.' : seat ? none : 'No open jobs and none done in 24 h.'}</p>
        : <>
          <ul className="cb-rows">{front.map(row)}</ul>
          {rest.length > 0 && <button type="button" className="cb-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'hide others' : `show all (${rest.length} more)`}</button>}
          {all && <ul className="cb-rows">{rest.map(row)}</ul>}
        </>}
    </Card>
  );
}
