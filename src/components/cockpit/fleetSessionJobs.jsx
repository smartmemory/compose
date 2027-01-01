import React from 'react';
import { useLoad } from '@cadence/ui';

/**
 * The jobs card under a selected session. The job registry keeps one file per session name, and a job carries nothing else about
 * the session that started it. That name is therefore the session's identity here, unless the session list has two sessions of it:
 * in that case we label their combined totals with the shared name.
 */

/** `pending`: the session list is not read yet; `shared`: how many sessions have the name, when more than one; `unread`: it cannot say. */
export function useSessionName(session, pollMs) {
  const { data, error } = useLoad(async (c) => (session && typeof c.getSessions === 'function' ? c.getSessions() : null), [Boolean(session)], pollMs);
  if (!session) return {};
  if (!data) return error ? { unread: true } : { pending: true };
  if (error || !Array.isArray(data.sessions) || data.errors?.length) return { unread: true };
  const same = data.sessions.filter((s) => s.name === session).length;
  return same > 1 ? { shared: same } : {};
}

/** The jobs recorded under the session's name, and their counts. */
export function narrowToSession(jobs, session) {
  const rows = jobs.filter((j) => j.session === session);
  const counts = { 'dead-open': 0, stalled: 0, alive: 0, unknown: 0, done: 0 };
  for (const j of rows) counts[j.state] = (counts[j.state] ?? 0) + 1;
  return { rows, counts };
}

export function SessionScopeLine({ session, shown, name, onClear }) {
  return (
    <div className="cb-row cb-small" data-job-scope>
      showing {shown} job{shown === 1 ? '' : 's'} {name.shared || name.unread || name.pending ? 'recorded under the name' : 'of session'} {session} · <button type="button" className="cb-link" onClick={onClear}>clear</button>
      {name.shared && <div role="status">{name.shared} sessions are named {session}. Jobs record only the name, so these totals combine {name.shared === 2 ? 'both' : 'all'} sessions.</div>}
      {name.unread && <div role="status">The session list could not be read, so another session with this name cannot be ruled out.</div>}
    </div>
  );
}
