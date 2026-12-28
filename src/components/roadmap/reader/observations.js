import { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { done, shownOf } from './model.js';

export function reconcile(prior, report, data) {
  if (report.cut !== data.cut || report.workspace !== data.workspace || report.revision !== data.revision)
    return prior;
  if (report.status === 'denied') return { status: 'denied' };
  if (['failed', 'unavailable'].includes(report.status)) return { status: report.status, last: prior.last };
  return { status: report.status, last: report };
}
export function useActivity(data, enabled) {
  const [result, set] = useState({ status: 'loading' });
  const [retry, bump] = useState(0);
  const [time, tick] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer;
    async function read() {
      try {
        const response = await wsFetch('/api/roadmap/reader/activity?cut=' + encodeURIComponent(data.cut), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          headers: { 'X-Compose-Workspace-Id': data.workspace },
        });
        const report = response.ok
          ? await response.json()
          : {
              ...data,
              status: [401, 403].includes(response.status)
                ? 'denied'
                : response.status === 409
                  ? 'expired'
                  : 'failed',
            };
        if (!controller.signal.aborted)
          set((old) => (report.status === 'expired' ? { status: 'expired' } : reconcile(old, report, data)));
      } catch {
        if (!controller.signal.aborted) set((old) => ({ status: 'failed', last: old.last }));
      }
      if (!controller.signal.aborted) {
        tick(Date.now());
        timer = setTimeout(read, 30000);
      }
    }
    read();
    const clock = setInterval(() => tick(Date.now()), 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [data, enabled, retry]);
  const age = result.last ? Math.max(0, Math.floor((time - Date.parse(result.last.readAt)) / 1000)) : null;
  const stale = age > 120 || result.status !== 'ok';
  const rows = (result.last?.rows ?? []).map((r) => ({
    ...r,
    // A job seen at work is as fresh as the reading that saw it, however long ago it began.
    fresh: r.fresh && !stale && (r.alive || time - Date.parse(r.at) <= 120000),
  }));
  const status = result.status === 'ok' && !rows.some((r) => r.current && r.fresh) ? 'stale' : result.status;
  return { ...result, age, rows, status, refresh: () => bump((n) => n + 1) };
}
/** The features whose job was seen at work in the last reading. */
export const atWork = ({ rows }) => new Set(rows.filter((r) => r.current && r.fresh && r.alive).map((r) => r.feature));

export function projectsFor(data) {
  return data.portfolio?.projects ?? [{ id: data.project, name: data.project, resources: [] }];
}
export function projectSummary(data, observations, project) {
  const items = data.features.filter((f) => !project || (f.project ?? data.project) === project);
  const confirmed = items.filter((f) => !f.ambiguous && !f.invalidRecord);
  const rows = observations.rows.filter((r) => !project || r.project === project);
  const current = rows.filter((r) => r.current && r.fresh);
  const running = current.filter((r) => r.state === 'running');
  return {
    items,
    confirmed,
    rows,
    current,
    running,
    complete: confirmed.filter(done).length,
    blocked: confirmed.filter((r) => shownOf(r) === 'BLOCKED').length,
    active: confirmed.filter((r) => ['IN_PROGRESS', 'PARTIAL'].includes(shownOf(r))).length,
  };
}
