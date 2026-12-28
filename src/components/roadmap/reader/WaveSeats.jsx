import React, { useEffect, useState } from 'react';
import { createCadenceDataClient } from '../../../lib/clients/cadence.js';
import { waveOffer } from './waves.js';
import { startBound, startWords } from '../../../overview/initiativeAvailability.js';
import { stamp } from './model.js';

const clock = at => new Date(at).toLocaleTimeString();
const missing = 'Seat evidence unavailable. Check Cadence before scheduling.';
const jobs = counts => counts.confirmed + ' confirmed · ' + counts.unverified + ' unverified · ' + counts.inactive + ' inactive';

export function WaveSeats({ workspace, waves, live, starts }) {
  const [sample, set] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function read() {
      try {
        if (!__CADENCE_UI__) return set({ error: true });
        const [cadence, data] = await Promise.all([
          import('@cadence/ui'),
          createCadenceDataClient().getSeats({
            workspace, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]),
          }),
        ]);
        if (!controller.signal.aborted) set({ data, assess: cadence.assessWave, at: Date.now() });
      } catch {
        if (!controller.signal.aborted) set({ error: true });
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 60000);
    }
    read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [workspace]);
  if (!sample) return <small role="status">Checking seat evidence…</small>;
  if (!sample.assess) return <p role="status">{missing}</p>;
  return <SeatAssessment {...{ sample, workspace, waves, live, starts }} />;
}

// `starts` is the bound the page shows above. A comparison over several projects reads no launch checks and passes none.
export function SeatAssessment({ sample, workspace, waves, live, starts }) {
  const { data, assess, at } = sample;
  const input = {
    items: (waves[0]?.items ?? []).map((item) => {
      const { row, reasons } = item;
      if (!live) return { workspace: row.workspace, id: row.localId, holds: reasons };
      const { busy } = waveOffer(item, live);
      return { workspace, id: row.id, holds: busy ? [...reasons, busy] : reasons };
    }),
    deferredByConflict: waves.slice(1).reduce((n, wave) => n + wave.items.filter(i => i.conflicts.length).length, 0),
    checkedAt: starts?.most == null ? null : new Date().toISOString(),
    places: starts?.most ?? null,
  };
  const report = assess(data, input, Date.now());
  const bound = starts ?? startBound({ free: null, gap: 'Free slots are read in the plan of each project' }, { total: report.demand, clear: report.eligible, waveSteps: 0 });
  const reading = data?.occupancy;
  const { hasEvidence: valid, current } = report;
  return (
    <details className="ex-seat-report" data-testid="wave-seats">
      <summary>
        {!live ? 'First wave · ' + report.demand + ' proposed' : report.demand ? 'First wave · ' + report.eligible + ' of ' + report.demand + ' clear of work holds' : 'No first wave in this scope'}
        {current ? ' · Fleet jobs · ' + reading.confirmed + ' confirmed · ' + reading.unverified + ' unverified' : ' · Seat evidence incomplete'}
      </summary>
      <p>
        {report.deferredByConflict} moved to later waves for conflicts.{' '}
        {report.demand > 0 && <b>{startWords(bound, 'of the first wave')}</b>} Quota and process counts cannot authorize a start.
      </p>
      {report.issues.length > 0 && <p className="rr-warn">{report.issues.join(' · ')}</p>}
      {valid ? <>
        <small>
          Shared fleet · {report.resources.length && data.source === 'usage_watch' ? report.reserved + ' reserved' : 'Reservations unknown'} · {jobs(reading)}. Checked {stamp(reading.observedAt)}.
          {' '}Quota decision {reading.quotaAt ? stamp(reading.quotaAt) : 'time unknown'}.
        </small>
        <ul>
          {report.resources.map(s => (
            <li key={s.id}>
              <strong>{s.label || s.id}</strong>
              <span>{s.reserved ? 'Reserved' : s.quota}</span>
              <span>{jobs(s.occupancy)}</span>
            </li>
          ))}
          <li><strong>Unmatched</strong><span /> <span>{jobs(reading.unmatched)}</span></li>
        </ul>
        <small>Cadence compares local process start times with open registrations. Remote jobs stay unverified. Inactive registrations have no matching live process.</small>
      </> : <small>{missing}</small>}
      <div><small>Next seat check {clock(at + report.refreshMs)}{live && ' · Use Check again to refresh all sources.'}</small></div>
    </details>
  );
}
