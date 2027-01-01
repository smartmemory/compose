import React from 'react';
import { useLoad } from '@cadence/ui';

// The strip and the Jobs card must agree on whether a seat was actually read.
export function fleetSeatClient(client) {
  return {
    ...client,
    async getSeats(...args) {
      const data = await client.getSeats(...args);
      if (!Array.isArray(data?.seats) || data.seats.some(s => !Array.isArray(s?.jobs))) {
        throw new Error('The seat list is incomplete.');
      }
      return data;
    },
  };
}

const key = j => JSON.stringify([j.session, j.id]);

export function useSeatJobs(seat, pollMs) {
  const { data, error } = useLoad(async c => (seat ? c.getSeats() : null), [Boolean(seat)], pollMs);
  if (!seat) return {};
  if (error || !data) return { pending: !error, error };
  const matching = data.seats.filter(s => s.id === seat);
  if (matching.length !== 1 || !['read', 'partial'].includes(data.occupancy?.registry)) return {};
  return { scope: { registrations: matching[0].jobs, partial: data.occupancy?.registry === 'partial' } };
}

// The two independent readings can straddle a job restart. An ID is local to
// its session. Require a matching launch and current process, never just an ID.
function current(job, registration) {
  if (!['alive', 'stalled'].includes(job.state) || !job.startProven || job.markBad) return false;
  if (registration.presence !== 'confirmed' || !registration.session || !registration.id) return false;
  if ((job.mark ?? null) !== (registration.mark ?? null)) return false;
  if (job.startedAt && registration.startedAt && job.startedAt !== registration.startedAt) return false;
  return Boolean(job.mark || (job.startedAt && job.startedAt === registration.startedAt));
}

export function narrowToSeat(jobs, { registrations, partial }) {
  const byKey = new Map(jobs.map(job => [key(job), job]));
  const unique = new Set();
  const repeated = new Set();
  for (const j of registrations) {
    if (unique.has(key(j))) repeated.add(key(j));
    unique.add(key(j));
  }
  const rows = [];
  let missing = 0, uncertain = 0;
  for (const registration of registrations) {
    const job = byKey.get(key(registration));
    if (repeated.has(key(registration)) || registration.presence !== 'confirmed' || !registration.id || !registration.session) uncertain++;
    else if (!job) missing++;
    else if (!current(job, registration)) uncertain++;
    else rows.push(job);
  }
  const counts = { 'dead-open': 0, stalled: 0, alive: 0, unknown: 0, done: 0 };
  for (const job of rows) counts[job.state]++;
  return { rows, counts, partial, missing, uncertain };
}

export function SeatScopeLine({ seat, shown, narrowed, onClear }) {
  const { missing, partial, uncertain } = narrowed;
  return (
    <div className="cb-row cb-small" data-job-scope>
      showing {shown} open job{shown === 1 ? '' : 's'} of seat {seat}
      <div className="cb-muted">Finished jobs are not listed by seat. View them in{' '}
        <button type="button" className="cb-link" onClick={onClear}>All seats</button>.
      </div>
      {missing > 0 && <div role="status">{missing} more job{missing === 1 ? '' : 's'} of this seat {missing === 1 ? 'is' : 'are'} not in this list.</div>}
      {uncertain > 0 && <div role="status">{uncertain} registration{uncertain === 1 ? '' : 's'} could not be verified. Check All seats.</div>}
      {partial && <div role="status">The job registry was only partly read. Some jobs of this seat may be missing.</div>}
    </div>
  );
}
