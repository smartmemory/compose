import ExpandVisual from '../components/ExpandVisual.jsx';
import React, { useState } from 'react';
import { ArrowRight, AlertCircle, Search } from 'lucide-react';
import { matches, stamp } from './model.js';
import { afterRelease, boundWords, capacityFor, capacityReason, MORE_JOBS, roomFacts, slotEvidence, slotFacts, startBound } from './initiativeAvailability.js';
import { seatRows } from './seats.js';
import { figureLine } from './figures.js';
import { notLoadedWords } from '../lib/sourceWords.js';
import useKeptFilter from '../lib/useKeptFilter.js';

/** fix r1 (Capacity recovery): one figure's source time, or why it is stale or missing. */
function When({ t, k }) {
  const cls = t?.error ? 'caution' : t?.stale ? 'caution' : 'muted';
  return (
    <small className={'when ' + cls} data-testid={'capacity-time-' + k}>
      {' '}
      {figureLine(t, stamp)}
    </small>
  );
}

// fix r2 (correction 5): the raw jobs error lives under "Show diagnostics", so the time label stays one short phrase.
const jobsTime = (t) => (t?.error ? { ...t, note: 'see diagnostics' } : t);

/** One window's remaining share, or "unavailable" when the reader printed none for it. */
function Window({ w, tag, seat }) {
  const low = w.left <= 10;
  const comparison = w.stream && [w.stream.source, w.stream.left == null ? 'unavailable' : w.stream.left+'% left', w.stream.observedAt && stamp(w.stream.observedAt), w.stream.resetsAt && 'Resets '+stamp(w.stream.resetsAt)].filter(Boolean).join(' · ');
  const hint = [w.source, w.issue, w.observedAt && 'Read ' + stamp(w.observedAt),
    w.idle ? 'Idle' : w.resetsAt && 'Resets ' + stamp(w.resetsAt), comparison].filter(Boolean).join(' · ');
  if (w.left == null) {
    return (
      <span className="win" data-period={tag} data-testid={'seat-' + tag} aria-label={seat + ' ' + tag + ' remaining unavailable' + (hint ? ', ' + hint : '')}>
        <small className="muted" style={{gridColumn:'1 / -1'}}>unavailable</small>
        {hint && <small className="caution" style={{gridColumn:'1 / -1'}}>{hint}</small>}
      </span>
    );
  }
  return (
    <span className="win" data-period={tag} data-testid={'seat-' + tag} aria-label={seat + ' ' + tag + ' remaining ' + w.left + '%' + (hint ? ', ' + hint : '')}
      title={hint || undefined}>
      <span className="meter">
        <i className={w.issue ? 'caution' : low ? 'held' : 'moving'} style={{ width: w.left + '%' }} />
      </span>
      <b className={low ? 'held' : ''}>{w.left}%</b>
      {!w.observedAt && <small className="caution" style={{gridColumn:'1 / -1'}}>Sample time unknown</small>}
      {hint && <small className={w.issue ? 'caution' : 'muted'} style={{gridColumn:'1 / -1'}}>{w.issue && 'Last known · '}{hint}</small>}
    </span>
  );
}

/** Under an unconfirmed "One more job": what is known, and the one thing only a start confirms. */
function Room({ facts, starts }) {
  if (!facts) return null;
  const { open, nextReset } = facts;
  const quota = starts.scope ? 'quota left' : 'room';
  const seats = open.length ? open.join(', ') + (open.length > 1 ? ' have ' : ' has ') + quota : 'No ' + facts.noun + ' is known to have ' + quota;
  return (
    <p className="muted" data-testid="overview-room">
      {starts.most !== 0 && boundWords(starts, MORE_JOBS) + ' '}{seats}.
      {nextReset && ' Next reset ' + stamp(nextReset.at) + ' (' + nextReset.seat + ').'}
      {' Reserved seats and the day budget are checked when the job starts.'}
    </p>
  );
}

// COMP-OVERVIEW-1 (plan section 4): 5h and 7d remaining per seat, by seat id; retired seats are not active capacity.
const seatLabel = ({ label, vendor }) => {
  const provider = vendor === 'claude' ? 'Claude' : vendor === 'codex' ? 'Codex' : vendor;
  return [label, provider].filter(Boolean).join(' · ');
};

function Seats({ bars }) {
  const rows = seatRows(bars);
  if (!rows) return <p data-testid="overview-seats-unavailable">Seat data unavailable</p>;
  return (
    <>
      <div className="seat windows sub">
        <span>Seat</span>
        <span>5h left</span>
        <span>7d left</span>
      </div>
      {rows.active.map((s) => (
        <div className="seat windows" key={s.key} data-testid="overview-seat" data-seat={s.title} data-status={s.status}>
          <span>
            {s.title}
            {(s.label || s.vendor) && <small className="muted"> {seatLabel(s)}</small>}
            {s.why && (
              <small className="caution" data-testid="overview-seat-uncertain">
                {' '}
                status uncertain: {s.why}
              </small>
            )}
          </span>
          <Window w={s.fiveH} tag="5h" seat={s.title} />
          <Window w={s.sevenD} tag="7d" seat={s.title} />
        </div>
      ))}
      {!rows.active.length && <p>No active seats reported</p>}
      {rows.retired.length > 0 && (
        <small className="muted" data-testid="overview-seats-retired">
          Retired, not counted: {rows.retired.map((s) => s.title + (s.label ? ' (' + s.label + ')' : '')).join(', ')}
        </small>
      )}
    </>
  );
}

const WORD = { yes: 'Yes, the allowance would be enough', no: 'No', unknown: 'Unknown' };

function Need({ name, value, set }) {
  return (
    <label className="need">
      <span>{name} share needed</span>
      <input type="range" min="1" max="100" value={value} aria-valuetext={value + ' percent'} onChange={(e) => set(Number(e.target.value))} />
      <output>{value}%</output>
    </label>
  );
}

/** COMP-ROOM-FLEET (A06): a what-if over the recorded allowance. It starts nothing, reserves nothing and sends no request. */
function AnotherJob({ data, now }) {
  const [key, pick] = useState('');
  const [fiveH, setFive] = useState(30);
  const [sevenD, setSeven] = useState(10);
  const seats = seatRows(data.seats, now)?.active ?? [];
  const r = key ? afterRelease(key, { fiveH, sevenD }, data, now) : null;
  const name = seats.find((s) => s.key === key)?.title;
  const slotReading = r && (r.slots.free == null ? 'Free slots unknown now: ' + r.slots.why + '. ' : r.slots.free + ' of ' + r.slots.max + ' slots free now. ');
  return (
    <section className="whatif" data-testid="another-job">
      <h3>Could another job start?</h3>
      <p className="muted">Pick a seat and estimate how much of each quota window the job would use before the next reset.</p>
      {!seats.length ? <p>No seat reading to answer from.</p> : (
        <div className="needs">
          <label className="need">
            <span>Seat released</span>
            <select value={key} onChange={(e) => pick(e.target.value)}>
              <option value="">Pick a seat</option>
              {seats.map((s) => <option key={s.key} value={s.key}>{s.title}{(s.label || s.vendor) && ' · ' + seatLabel(s)}</option>)}
            </select>
          </label>
          <Need name="5 hour" value={fiveH} set={setFive} />
          <Need name="7 day" value={sevenD} set={setSeven} />
        </div>
      )}
      <div role="status" data-testid="another-job-answer" data-answer={r?.answer}>
        {key && !r && <p>This seat is no longer in the reading. Pick another.</p>}
        {r && <>
          <p className={r.answer === 'yes' ? '' : 'caution'}>
            <span>
            <strong>{data.slotScope && r.answer === 'yes' ? 'Enough quota for this estimate' : WORD[r.answer]}.</strong>{' '}
            {data.slotScope && slotReading}
            {r.left && 'After the job ' + name + ' would have ' + r.left.fiveH + '% of its 5 hours and ' + r.left.sevenD + '% of its 7 days left.'}
            {r.reasons.length > 0 && r.reasons.join('. ') + '.'}
            </span>
          </p>
          <p className="muted">
            {r.resets.length ? 'Next reset of ' + name + ': ' + r.resets.map((x) => x.name + ' ' + stamp(x.at)).join(', ') + '. ' : 'Next reset of ' + name + ' unknown. '}
            {!data.slotScope && slotReading}
            {data.slotScope ? 'Quota resets do not free up slots.' : 'A reset gives allowance back, it adds no slot.'}
          </p>
        </>}
      </div>
      {seats.length > 0 && <small className="muted">Estimates use each full allowance. This check never releases a seat or starts a job.</small>}
    </section>
  );
}

export function Capacity({ data, go, compact = false, refresh, busy: refreshing }) {
  const { seats, active, max, openJobs, busy, agents, launchable, fleetLoading: loading = {} } = data;
  const pending = loading.slots || loading.status || loading.queue;
  // Nobody set up seats, a fleet or Cadence here, and none of them failed: there is nothing to read.
  if (data.statusAbsent && data.queueAbsent && active == null && !seats?.length && !data.missing?.includes('seats')) {
    return <section data-visual="panel" className="capacity"><h2>Capacity</h2><p>No seats or fleet are set up on this computer.</p></section>;
  }
  const now = Date.now();
  const slotTime = data.times?.slots;
  const gap = loading.slots ? null : slotEvidence(data, now).gap;
  const future = slotTime?.at > now;
  const slotError = future ? 'Slot reading is in the future' : gap;
  const fit = loading.slots ? null : capacityFor(1, data, now);
  const facts = !fit || fit.state === 'free' ? null : roomFacts(data, now);
  const blocked = data.queue?.filter((x) => x.decision === 'blocked').length;
  return (
    <section data-visual="panel" className="capacity">
      <div className="sectionHead">
        <h2>{compact ? 'Capacity' : 'Seat allowance'}</h2>
        <ExpandVisual name="Capacity" />
        {compact && (
          <button className="ghost" onClick={() => go('capacity')}>
            Fleet <ArrowRight />
          </button>
        )}
      </div>
      <p data-testid="overview-fit" className={loading.slots || fit.state === 'free' ? 'muted' : 'caution'}>
        <strong>{fit?.scope || 'One more job'} · </strong>{loading.slots ? 'Checking slots…' : capacityReason(fit)}
        {!compact && ' Cadence evaluates eligibility separately. Starting work still requires approval.'}
      </p>
      {!loading.slots && <Room facts={facts} starts={startBound(slotFacts(data, now))} />}
      {(compact || data.fleetRefreshing) && <small className="muted" data-testid="overview-fleet-time">
        Fleet · {data.fleetRefreshing && 'Refreshing · last read '}{data.fleetAt ? stamp(data.fleetAt) : pending ? 'Loading…' : 'time unavailable'}
        {data.fleetStale && ' · Last known'}
      </small>}
      <Seats bars={seats} />
      {!compact && (
        <p className="seatTime">
          Seat reading <When t={data.times?.seats} k="seats" />
        </p>
      )}
      {!compact && <AnotherJob data={data} now={now} />}
      <div className="fleet">
        <div className="pair">
          <span>
            {data.slotScope === 'detached-claude' ? 'Detached Claude slots used' : 'Stratum slots used'}{!compact && !loading.slots && (future
              ? <small className="when caution" data-testid="capacity-time-slots"> {slotError}</small>
              : <When t={slotTime} k="slots" />)}
          </span>
          <strong>{loading.slots ? 'Loading…' : active == null || future ? 'Unknown' : active + ' / ' + max}</strong>
          {slotError && active != null && <small className="caution">{future ? 'Check the source clock' : 'Last known · ' + slotError}</small>}
        </div>
        {!compact && !data.statusAbsent && (
          <div className="pair">
            <span>
              Busy sessions{!loading.status && <When t={data.times?.busy} k="busy" />}
            </span>
            <strong>{loading.status ? 'Loading…' : busy ?? 'Unknown'}</strong>
          </div>
        )}
        {!data.queueAbsent && <button className="pair" onClick={() => go('queue')}>
          <span>
            Cadence queue{!compact && !loading.queue && <When t={data.times?.queue} k="queue" />}
          </span>
          <strong>
            {loading.queue ? 'Loading…' : launchable == null ? 'Unknown' : launchable + ' launchable'}
            {blocked != null ? ' · ' + blocked + ' blocked' : ''} <ArrowRight />
          </strong>
        </button>}
        {!data.statusAbsent && <div className="pair">
          <span>
            Open jobs{!compact && !loading.status && <When t={jobsTime(data.times?.jobs)} k="jobs" />}
          </span>
          {loading.status ? <span role="status">Loading…</span> : openJobs == null ? (
            <span className="caution" data-testid="overview-jobs-unavailable">
              <AlertCircle />
              Jobs unavailable
            </span>
          ) : (
            openJobs
          )}
        </div>}
      </div>
      {openJobs == null && data.jobsError && !data.statusAbsent && (
        <details className="jobsDiag" data-testid="overview-jobs-diagnostics">
          <summary>Show diagnostics</summary>
          <pre>{data.jobsError}</pre>
        </details>
      )}
      {data.stale.map((s) => (
        <small className="caution" key={s.name}>
          {s.name} · last known {s.time ? stamp(s.time) : 'reading'}
        </small>
      ))}
      {data.fleetError && (
        <p className="caution" role="alert" data-testid="overview-fleet-failed">
          {notLoadedWords('Fleet refresh failed.', data.fleetError)}{' '}
          {data.fleetStale && data.fleetFetchedAt
            ? 'Showing the last reading, from ' + stamp(data.fleetFetchedAt) + '.'
            : 'No fleet reading yet.'}
        </p>
      )}
      {!pending && (data.fleetError || openJobs == null || data.stale.length > 0 || active == null || launchable == null) && (
        <div className="recovery">
          <small>
            Check for a newer reading.
          </small>
          {refresh && (
            <button className="ghost" disabled={refreshing} onClick={refresh} data-testid="overview-fleet-retry">
              {data.fleetError ? 'Retry' : 'Refresh'}
            </button>
          )}
        </div>
      )}
      {compact && (data.fleetAt || data.fleetFetchedAt) && (
        <small className="muted">Fleet reading · {stamp(data.fleetAt || data.fleetFetchedAt)}</small>
      )}
      {!compact && (
        <>
          <p className="muted">
            Seat percentages are remaining quota per window.{' '}
            {data.slotScope === 'detached-claude' ? 'Stratum counts detached Claude jobs here. This count says nothing about Codex capacity.' : 'Stratum counts concurrent jobs.'}
          </p>
          <h3>{data.slotScope === 'detached-claude' ? 'Detached Claude jobs' : 'Stratum jobs'} by session</h3>
          {agents?.length ? (
            Object.entries(
              agents.reduce((map, j) => {
                const key = [j.session, j.label].filter(Boolean).join(' · ') || 'Unassigned';
                map[key] = (map[key] || 0) + 1;
                return map;
              }, Object.create(null)),
            ).map(([k, v]) => (
              <div className="pair record" key={k}>
                {k}
                <b>{v}</b>
              </div>
            ))
          ) : (
            <p>{loading.slots ? 'Loading…' : agents ? 'No jobs reported' : 'Job details unavailable'}</p>
          )}
          {data.fleetAt && <p className="muted">Fleet reading · {stamp(data.fleetAt)}</p>}
        </>
      )}
    </section>
  );
}

/** The time of Cadence's decision. A server that does not name it: the time of the reading, as before. */
function Eligibility({ data }) {
  const t = data.times?.queue;
  if (t?.decided) {
    if (!t.at) return 'Cadence does not say when it decided';
    return t.stale
      ? <span className="caution" data-testid="queue-old">Last known: Cadence decided at {stamp(t.at)}, not since. This list may be out of date</span>
      : 'Cadence decided at ' + stamp(t.at);
  }
  return (data.stale.some((s) => s.name === 'Cadence') ? 'Last known eligibility at ' : 'Eligibility at ') + (data.schedulerAt ? stamp(data.schedulerAt) : 'last reading');
}

/** When Cadence looks next. It checks every 15 minutes, so a decision older than 10 minutes is usual and does not hide the time. */
function NextLook({ at, stale }) {
  if (stale || !Number.isFinite(Date.parse(at))) return 'Next evaluation time unavailable. Refresh for a new reading.';
  return Date.parse(at) > Date.now() ? 'Next evaluation · ' + stamp(at)
    : 'The next evaluation was due ' + stamp(at) + ' and is not recorded yet. Refresh for a new reading.';
}

export function Queue({ data }) {
  const [filter, select] = useKeptFilter(['queue', 'status'], 'all');
  const [q, search] = useKeptFilter(['queue', 'search']);
  const [limit, show] = useState(40);
  if (data.fleetLoading?.queue) return <p role="status">Loading Cadence queue…</p>;
  if (data.queueAbsent) return <p>No Cadence is set up on this computer, so there is no queue to show.</p>;
  if (!data.queue) return <p>Cadence queue unavailable. Check the source in Compose.</p>;
  const results = data.queue.filter(
    (x) => matches(q, x.id, x.title, x.lane, ...(x.blockers ?? [])) && (filter === 'all' || (x.decision || 'unknown') === filter),
  );
  return (
    <section>
      <div className="sectionHead">
        <h2>
          Cadence queue <span className="number">{results.length}</span>
        </h2>
        <label className="field">
          <Search />
          <input
            aria-label="Search queue"
            placeholder="Search queue"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select aria-label="Queue status" value={filter} onChange={(e) => select(e.target.value)}>
          <option value="all">All decisions</option>
          <option value="launchable">Launchable</option>
          <option value="blocked">Blocked</option>
          <option value="unknown">Unclassified</option>
        </select>
      </div>
      <p className="muted">
        {data.queueRefreshing && 'Refreshing queue · '}<Eligibility data={data} />. Start checks for a free slot again before launching.
        {data.launchable == null && data.launchableReason && ' ' + data.launchableReason}
      </p>
      <p className="muted" data-testid="queue-next">
        <NextLook at={data.nextEvaluation} stale={data.fleetStale} />
      </p>
      {results.slice(0, limit).map((x, i) => (
        <details key={JSON.stringify([x.lane, x.id, i])} data-testid="queue-entry">
          <summary>
            <span className={x.decision === 'launchable' ? 'done' : 'muted'}>
              {x.decision || 'Unclassified'}
            </span>{' '}
            · {x.title || x.id}
          </summary>
          <code>
            {x.lane} / {x.id}
          </code>
          {Number.isFinite(Date.parse(x.since)) && <p className="muted">Cadence record since {stamp(x.since)}</p>}
          {x.blockers?.length ? (
            <ul className="list-disc pl-5">{x.blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
          ) : <p>{x.blocker || 'No blocker supplied'}</p>}
        </details>
      ))}
      {!results.length && <p>No matching items. Try another filter.</p>}
      {results.length > limit && (
        <button className="outline" onClick={() => show(limit + 40)}>
          Show more
        </button>
      )}
    </section>
  );
}
