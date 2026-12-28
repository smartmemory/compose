/**
 * useRoadmapLevels.js — paged, on-open loading of roadmap levels for both roadmap screens
 * (COMP-ROADMAP-SCREEN-TWO-WAYS-1). Holds only the levels a user opened: `levels[key]` is
 * `{ children, total, next_offset, loading, error }`, where key is 'root' or `<level>:<id>` of the parent.
 * A sort change drops everything and reloads the block level; answers from an older sort are ignored.
 * A level may carry a filter `{ flag, q }` (COMP-ROADMAP-SCREEN-MAP-FINISH-1): it is kept per level key, sent with every
 * page of that level, and `setFilter` reloads that one level from its first page (older answers for it are ignored).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRoadmapLevel, childQuery } from './roadmapMapClient.js';

export const ROOT = 'root';
export const keyOf = (node) => `${node.level}:${node.id}`;

export function useRoadmapLevels(sort = 'file') {
  const [levels, setLevels] = useState({});
  const cut = useRef(null);
  const gen = useRef(0);
  const filters = useRef({}); // level key -> { flag, q }
  const seq = useRef({});     // level key -> latest request number, so a slow old filter answer cannot overwrite a newer one

  const load = useCallback(async (key, query, offset = 0) => {
    const g = gen.current;
    const n = (seq.current[key] = (seq.current[key] ?? 0) + 1);
    setLevels((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { children: [], total: null, next_offset: null }), loading: true, error: null } }));
    try {
      const body = await fetchRoadmapLevel({ ...query, ...(filters.current[key] ?? {}), sort, offset, cut: cut.current });
      if (g !== gen.current || n !== seq.current[key]) return;
      if (body.scope?.cut) cut.current = body.scope.cut;
      setLevels((prev) => {
        const old = offset > 0 ? prev[key]?.children ?? [] : [];
        return { ...prev, [key]: { children: old.concat(body.children), total: body.total, next_offset: body.next_offset, loading: false, error: null,
          scope: body.scope, not_parsed: body.not_parsed ?? null } }; // COMP-ROADMAP-RECORDS-LOADER-1: block level only
      });
    } catch (e) {
      if (g !== gen.current || n !== seq.current[key]) return;
      setLevels((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { children: [] }), loading: false, error: String(e.message ?? e) } }));
    }
  }, [sort]);

  useEffect(() => {
    cut.current = null;
    gen.current += 1;
    filters.current = {};
    seq.current = {};
    setLevels({});
    load(ROOT, {}, 0);
  }, [load]);

  /** Load a node's children once (first page). */
  const open = useCallback((node) => {
    const q = childQuery(node);
    if (q && !levels[keyOf(node)]) load(keyOf(node), q, 0);
  }, [levels, load]);

  /** Load the next page of a node's children (or of the block level when node is null). */
  const more = useCallback((node) => {
    const key = node ? keyOf(node) : ROOT;
    const lv = levels[key];
    if (lv && lv.next_offset != null && !lv.loading) load(key, node ? childQuery(node) : {}, lv.next_offset);
  }, [levels, load]);

  /** Filter one level (node = its parent, null = the block level) and reload it from page one. An empty filter clears it. */
  const setFilter = useCallback((node, filter) => {
    const key = node ? keyOf(node) : ROOT;
    const f = { flag: filter?.flag || undefined, q: filter?.q?.trim() || undefined };
    const had = filters.current[key];
    if (!f.flag && !f.q) { if (!had) return; delete filters.current[key]; } else filters.current[key] = f;
    load(key, node ? childQuery(node) : {}, 0);
  }, [load]);

  return { levels, open, more, setFilter };
}
