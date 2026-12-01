/**
 * useLookSources.js — the two lookups the Live work view joins beside the unit index (COMP-PLAN-LOOK-1 fix r1):
 * - the roadmap records lookup (GET /api/roadmap/map/units), the same records the roadmap screen reads;
 * - the Cadence board's belt (GET /api/cadence-ui/belt), so "Open unit" is offered only where the board shows that unit.
 * Each is `{status: 'loading'|'ok'|'error', ..., error}` plus a `reload`. A failed read is reported as such, never as an
 * empty lookup (an unreadable roadmap is "lookup unavailable", not "unlinked").
 */
import { useCallback, useEffect, useState } from 'react';
import { wsFetch } from '../../../../lib/wsFetch.js';

function useJson(url, pick) {
  const [state, setState] = useState({ status: 'loading', error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await wsFetch(url);
        if (!res.ok) throw new Error(`${url} ${res.status}`);
        const body = await res.json();
        if (live) setState({ status: 'ok', error: null, ...pick(body) });
      } catch (e) {
        const error = String(e?.message ?? e);
        console.warn(`[live-work] WARNING ${url} unreadable: ${error}`);
        if (live) setState((prev) => ({ ...prev, status: 'error', error }));
      }
    })();
    return () => { live = false; };
  }, [url, pick, n]);
  const reload = useCallback(() => setN((k) => k + 1), []);
  return { ...state, reload };
}

const pickRoadmap = (b) => ({ units: b?.units ?? {}, recordsFile: b?.records_file ?? null });
const pickBelt = (b) => ({ rows: Array.isArray(b?.units) ? b.units.map((u) => ({ id: String(u.id), lane: String(u.lane) })) : [] });

export const useRoadmapUnits = () => useJson('/api/roadmap/map/units', pickRoadmap);
export const useCadenceBelt = () => useJson('/api/cadence-ui/belt', pickBelt);

/**
 * Where "Open unit" can go for (lane, id): `{open: true}` only when the board has exactly one row with that id and it is in
 * that lane (the board indexes by id alone, so a shared id would open another lane's row). Otherwise `{open: false, why}`.
 */
export function beltTarget(belt, lane, id) {
  if (!belt || belt.status === 'loading') return { open: false, why: 'checking the Cadence board...' };
  if (belt.status !== 'ok') return { open: false, why: `the Cadence board could not be read (${belt.error ?? 'no reason given'})` };
  const lanes = belt.rows.filter((r) => r.id === id).map((r) => r.lane);
  if (lanes.length === 1 && lanes[0] === lane) return { open: true };
  if (lanes.length === 0) return { open: false, why: 'not on the Cadence board (landed before its window, or a state the board does not show)' };
  if (!lanes.includes(lane)) return { open: false, why: `on the Cadence board only in lane ${lanes.join(', ')}, not ${lane}` };
  return { open: false, why: `the id is on the Cadence board in ${lanes.length} lanes (${lanes.join(', ')}), so it cannot open this lane's row` };
}
