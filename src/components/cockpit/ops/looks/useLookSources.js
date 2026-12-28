/**
 * useLookSources.js — the two lookups the Live work view joins beside the unit index (COMP-PLAN-LOOK-1 fix r1):
 * - the roadmap records lookup (GET /api/roadmap/map/units), the same records the roadmap screen reads;
 * - the Cadence board's belt (GET /api/cadence-ui/belt), so "Open unit" is offered only where the board shows that unit.
 * Each is `{status: 'loading'|'ok'|'error', ..., error}` plus a `reload`. A failed read is reported as such, never as an
 * empty lookup (an unreadable roadmap is "lookup unavailable", not "unlinked"). `absent` marks a failure because there is nothing
 * to read (404), which another try does not mend.
 */
import { useCallback, useEffect, useState } from 'react';
import { wsFetch } from '../../../../lib/wsFetch.js';
import { whyWords } from '../../../../lib/sourceWords.js';

function useJson(url, pick) {
  const [state, setState] = useState({ status: 'loading', error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await wsFetch(url);
        const body = await res.json().catch(() => null);
        if (!res.ok) throw Object.assign(new Error(body?.error ?? `${url} ${res.status}`), { absent: res.status === 404 });
        if (!body) throw new Error(`${url} gave no JSON`);
        if (body?.configured === false) throw new Error(body.reason);
        if (live) setState({ status: 'ok', error: null, ...pick(body) });
      } catch (e) {
        const error = String(e?.message ?? e);
        console.warn(`[live-work] WARNING ${url} unreadable: ${error}`);
        if (live) setState((prev) => ({ ...prev, status: 'error', error, absent: e?.absent === true }));
      }
    })();
    return () => { live = false; };
  }, [url, pick, n]);
  const reload = useCallback(() => setN((k) => k + 1), []);
  return { ...state, reload };
}

const pickRoadmap = (b) => ({ units: b?.units ?? {}, records: b?.records ?? {}, blocks: b?.blocks ?? {}, recordsFile: b?.records_file ?? null, root: b?.project_root ?? null });
const pickBelt = (b) => ({ rows: Array.isArray(b?.units) ? b.units.map((u) => ({ id: String(u.id), lane: String(u.lane) })) : [] });

export const useRoadmapUnits = () => useJson('/api/roadmap/map/units', pickRoadmap);
export const useCadenceBelt = () => useJson('/api/cadence-ui/belt', pickBelt);

/**
 * Where "Open unit" can go for (lane, id), as a hint from Ops' own belt read: `{open: true}` when the board has a row with that
 * id in that lane (fix r2: the Board selects by lane and id and says "not on the board" itself when its own later read has no
 * such row, so an id shared with other lanes no longer blocks it). Otherwise `{open: false, why}` and the panel shows the unit's record.
 */
export function beltTarget(belt, lane, id) {
  if (!belt || belt.status === 'loading') return { open: false, why: 'checking the Cadence board...' };
  if (belt.status !== 'ok') return { open: false, why: whyWords(belt.error) || 'the Cadence board could not be read' };
  const lanes = belt.rows.filter((r) => r.id === id).map((r) => r.lane);
  if (lanes.includes(lane)) return { open: true };
  if (lanes.length === 0) return { open: false, why: 'not on the Cadence board (landed before its window, or a state the board does not show)' };
  return { open: false, why: `on the Cadence board only in lane ${lanes.join(', ')}, not ${lane}` };
}
