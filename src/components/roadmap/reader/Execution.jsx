// Proposals stay local to the roadmap address. Only a reviewed launch can start work.
import React, { useState } from 'react';
import { GitBranch, ArrowRight, Activity, RefreshCw } from 'lucide-react';
import { label, reviewReason, stamp } from './model.js';
import { parallelAddress } from './navigation.js';
import { QuotaDetail } from './QuotaDetail.jsx';
import { wavePlan, proposedWidth, learnFrom, waveOffer, waveStarts } from './waves.js';
import { WaveSimulation } from './WaveSimulation.jsx';
import { Evidence, LongestPaths, Places, Timings, WaveScope, WhyWave } from './WaveDetails.jsx';
import { useExecution } from './useExecution.js';
import { Attempts } from './Activity.jsx';
import { QueueConflicts } from './QueueConflicts.jsx';
import { WaveSeats } from './WaveSeats.jsx';
import { WorkflowRuns } from './WorkflowRuns.jsx';
import { besideWords, startWords } from '../../../overview/initiativeAvailability.js';
import './execution.css';
import useKeptFilter from '../../../lib/useKeptFilter.js';

const minutes = (ms) => Math.max(1, Math.round(ms / 60000)) + ' min';
export function Execution(ctx) {
  const { data, route, go, observations, handoffs } = ctx;
  const live = useExecution(data.workspace, proposedWidth(route));
  const [seatCheck, recheckSeats] = useState(0);
  const [page, setPage] = useState(0);
  const selection = route.selection || 'active';
  const update = (changes, replace = false) => {
    setPage(0);
    go({ ...changes, wave: '', watch: '' }, replace);
  };
  const refresh = () => {
    recheckSeats(n => n + 1);
    live.refresh();
    observations.refresh();
    handoffs.refresh();
  };
  if (route.simulation) return <WaveSimulation {...{ ctx, live, update, refresh }} />;
  const result = wavePlan(ctx, live.reading);
  const { waves, plan, width, path } = result;
  const starts = waveStarts(waves[0], live, handoffs);
  const start = page * 8 < waves.length ? page * 8 : 0;
  const held = [
    ...result.holds,
    ...plan.blocked.map((row) => ({ row, reason: 'Blocked' })),
    ...plan.check.map((row) => ({ row, reason: reviewReason(ctx.index, row) })),
  ];
  return (
    <section className="ra ex" aria-label="Execution readiness">
      <div className="rr-panel rr-pad">
        <div className="rr-line rr-between">
          <h2>Execution readiness</h2>
          <div className="rr-line">
            <button onClick={refresh}>
              <RefreshCw /> Check again
            </button>
            <button className="rr-primary" data-rm="compare-waves" onClick={() => update({ simulation: String(width === 1 ? 2 : width - 1) })}>
              Compare capacity
            </button>
            <button onClick={() => go(parallelAddress(selection === 'target' ? route.target : '', '', route.project,
              ['all', 'target'].includes(selection) ? '' : selection))}>
              <GitBranch /> Parallel paths
            </button>
          </div>
        </div>
        <div className="rr-line ex-controls">
          <WaveScope {...{ data, route, update }} />
          <Places title="Parallel limit" value={proposedWidth(route)} set={width => update({ width })} />
          <span>
            {plan.total.toLocaleString()} in scope · {path.outside} outside prerequisites · {held.length} held
          </span>
        </div>
        <div className="ex-summary">
          <div>
            <small>What-if waves</small>
            <b>{waves.length}</b>
          </div>
          <div>
            <small>Dependency depth</small>
            <b>{path.columns.length}</b>
          </div>
          <div>
            <small>Free fleet slots</small>
            <b>{live.free ?? 'Unknown'}</b>
          </div>
          <div>
            <small>Launch checks</small>
            <b>{live.loading ? 'Reading…' : live.reading?.complete ? 'Available' : 'Incomplete'}</b>
          </div>
        </div>
        {starts && (
          <p data-testid="start-bound">
            <strong>{startWords(starts, 'of the first wave')}</strong> {besideWords(starts)}
          </p>
        )}
        <small>
          What-if limit {live.planned} · {live.reading?.waveLimit ? 'Wave cap ' + live.reading.waveLimit.max + ' (' + live.reading.waveLimit.source + ')' : 'Wave cap unavailable, using a planning limit of 3'}.
        </small>
        <Evidence live={live} />
        {path.columns.length > 0 && <>
          <LongestPaths result={result} />
          <details><summary>Effort and time in waves</summary>
            <Timings result={result} />
            <small>Each wave waits for its slowest item. Calendar delays and idle time are excluded.</small>
          </details>
        </>}
        <WaveSeats key={JSON.stringify([data.workspace, seatCheck])} workspace={data.workspace} waves={waves} live={live} starts={starts} />
        <QuotaDetail bars={live.seats} />
        <QueueConflicts reading={live.reading} />
        <p>
          Preview only. Waves prioritize critical paths and separate shared lanes, repositories, work units, people and files. Items on release hold are left out, with the work that waits for them. Calendar notes are advisory.
          Undeclared conflicts and seat availability still need confirmation.
        </p>
        {(!live.reading?.complete ||
          !observations.last ||
          observations.last.coverage !== 'complete' ||
          handoffs.stale) && (
          <small className="rr-warn">Coverage is incomplete. Missing reports cannot establish idle workers.</small>
        )}
        {plan.unavailable > 0 && <p>{plan.unavailable} unavailable in this scope.</p>}
      </div>
      {!plan.total && (
        <div className="rr-panel rr-pad">
          No open items in this selection.{' '}
          <button onClick={() => go({ tab: 'grooming', item: '' })}>Open grooming</button>
        </div>
      )}
      {waves.length > 0 && (
        <>
          <div className="rr-line rr-between">
            <h3>
              What-if wave preview · {start + 1}–{Math.min(start + 8, waves.length)} of {waves.length}
            </h3>
            <div className="rr-line">
              {waves.length > 8 && (
                <>
                  <button disabled={!start} onClick={() => setPage(page - 1)}>
                    Previous waves
                  </button>
                  <button disabled={start + 8 >= waves.length} onClick={() => setPage(page + 1)}>
                    Next waves
                  </button>
                </>
              )}
              <button onClick={() => go({ mode: 'learning', watch: '' })}>
                Review outcomes <ArrowRight />
              </button>
            </div>
          </div>
          <div className="ex-waves" tabIndex={0} aria-label="Proposed execution waves" key={start + selection + width}>
            {waves.slice(start, start + 8).map((wave) => (
              <Wave key={wave.number} {...{ wave, go, live, result }} />
            ))}
          </div>
        </>
      )}
      {held.length > 0 && (
        <details className="rr-panel rr-pad">
          <summary>
            {held.length} left out of the waves · {result.holds.length} on or behind a release hold, {plan.blocked.length} blocked and{' '}
            {plan.check.length} need review
          </summary>
          {held.map(({ row: r, reason }) => (
            <button
              key={r.id}
              onClick={() => go(parallelAddress(r.id, '', route.project, ['all', 'target'].includes(selection) ? '' : selection))}
            >
              {r.id} · {r.title} <small className="rr-warn">{reason}</small>
            </button>
          ))}
        </details>
      )}
    </section>
  );
}

function Wave({ wave, go, live, result }) {
  const ids = wave.items.map((i) => i.row.id);
  return (
    <article>
      <div className="rr-line rr-between">
        <h3>
          Wave {wave.number} · {ids.length}
        </h3>
        <button onClick={() => go({ mode: 'monitor', wave: JSON.stringify(ids), watch: '' })}>
          <Activity /> Monitor wave
        </button>
      </div>
      {wave.items.map((item) => {
        const { row, critical, outside, current, reasons, estimate, deferred, constraints, conflicts } = item;
        const attempt = current.find((r) => ['running', 'requested', 'queued'].includes(r.state)) ?? current[0];
        const { offer, hold } = waveOffer(item, live);
        const why = reasons[0] || hold;
        return (
          <React.Fragment key={row.id}>
            <button
              className="ex-card"
              data-critical={critical}
              data-outside={outside}
              onClick={() => go({ mode: 'control', watch: row.id, project: '', wave: '' })}
            >
              <small>
                {row.id}
                {critical ? ' · Critical' : ''}
                {outside ? ' · Outside selection' : ''}
              </small>
              <b>{row.title}</b>
              <span className={why ? 'rr-warn' : 'ex-ok'}>{why || 'Review launch'}</span>
              {attempt && (
                <small>
                  {attempt.fresh ? '' : 'Last known · '}
                  {label(attempt.state)} · {attempt.responsible}
                </small>
              )}
              <small>
                {offer
                  ? [offer.lane, offer.engine, offer.model].filter(Boolean).join(' · ')
                  : [...constraints].join(' · ') || 'Unassigned'}
              </small>
              {deferred && <small>{conflicts.length ? 'Shared · ' + conflicts.join(' · ') : 'Moved later for capacity or shared work'}</small>}
              {row.planningFactors && (
                <small>
                  {row.planningFactors.remainingMinutes == null ? 'Remaining effort unknown' : row.planningFactors.remainingMinutes + ' min left'}
                  {row.planningFactors.risk && ' · ' + label(row.planningFactors.risk) + ' risk'}
                </small>
              )}
              {estimate?.median && (
                <small>
                  {minutes(estimate.median)} median · {estimate.samples.length} {estimate.type || 'project'} jobs
                </small>
              )}
            </button>
            <WhyWave {...{ result, item }} />
          </React.Fragment>
        );
      })}
    </article>
  );
}

const jobTiles = {
  ended: 'Ended jobs', failed: 'Failed jobs', refused: 'Refused jobs', retry: 'Gate retries', recovered: 'Recovered jobs',
};
export function Learning(ctx) {
  const { summary, index, observations, go } = ctx;
  const rows = summary.rows;
  const [filter, choose] = useKeptFilter(['roadmap learning', 'outcome'], 'ended');
  const groups = learnFrom(rows, index);
  const counts = ['ended', 'failed', 'refused', 'retry', 'recovered'].map((id) => ({
    id,
    items: rows.filter((r) => (id === 'retry' ? r.retry > 0 : id === 'recovered' ? r.recovered : r.state === id)),
  }));
  const current = counts.find((c) => c.id === filter);
  return (
    <section className="ra ex" aria-label="Execution outcomes">
      <div className="rr-panel rr-pad">
        <div className="rr-line rr-between">
          <h2>Learn from attempts</h2>
          <button onClick={() => go({ mode: 'waves', watch: '' })}>Plan waves</button>
        </div>
        <small>
          Jobs: {rows.length} verified attempts in this project scope · {observations.last?.coverage ?? 'Unknown'} coverage.
          Ended includes stopped jobs. A result alone does not prove delivery.
        </small>
        <div className="ex-summary">
          {counts.map(({ id, items }) => (
            <button key={id} aria-pressed={id === filter} onClick={() => choose(id)}>
              <small>{jobTiles[id]}</small>
              <b>{rows.length || observations.status === 'empty' ? items.length : '—'}</b>
              <i style={{ width: (100 * items.length) / Math.max(1, rows.length) + '%' }} />
            </button>
          ))}
        </div>
        <WorkflowRuns workspace={ctx.data.workspace} narrowed={!!ctx.route?.project} />
        <h3>Planning estimates</h3>
        <small>
          Waves use median elapsed time from at least three jobs in a project and work class. With less evidence they
          show the project baseline. Retries and reconciled records can overlap the outcome counts.
        </small>
        {!groups.size && <p>No verified job timings in this scope.</p>}
        {[...groups.values()].map((g) => (
          <details key={JSON.stringify([g.project, g.type])}>
            <summary>
              {g.project} · {g.type || 'Project baseline'} · {g.median ? minutes(g.median) : 'Insufficient history'} ·{' '}
              {g.samples.length} samples
            </summary>
            {g.samples.map((r) => (
              <p key={r.job + r.at}>
                {r.unit} · {minutes(r.durationMs)} · {stamp(r.at)}
              </p>
            ))}
          </details>
        ))}
      </div>
      <h3>
        {label(filter)} · {current.items.length}
      </h3>
      <Attempts {...ctx} rows={current.items} />
    </section>
  );
}
