/**
 * useRoadmapLevels.js — paged, on-open loading of roadmap levels for both roadmap screens
 * (COMP-ROADMAP-SCREEN-TWO-WAYS-1). Holds only the levels a user opened: `levels[key]` is
 * `{ children, total, next_offset, loading, error }`, where key is 'root' or `<level>:<id>` of the parent.
 * A sort change drops everything and reloads the block level; answers from an older sort are ignored.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRoadmapLevel, childQuery } from './roadmapMapClient.js';

export const ROOT = 'root';
export const keyOf = (node) => `${node.level}:${node.id}`;

export function useRoadmapLevels(sort = 'file') {
  const [levels, setLevels] = useState({});
  const gen = useRef(0);

  const load = useCallback(async (key, query, offset = 0) => {
    const g = gen.current;
    setLevels((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { children: [], total: null, next_offset: null }), loading: true, error: null } }));
    try {
      const body = await fetchRoadmapLevel({ ...query, sort, offset });
      if (g !== gen.current) return;
      setLevels((prev) => {
        const old = offset > 0 ? prev[key]?.children ?? [] : [];
        return { ...prev, [key]: { children: old.concat(body.children), total: body.total, next_offset: body.next_offset, loading: false, error: null } };
      });
    } catch (e) {
      if (g !== gen.current) return;
      setLevels((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { children: [] }), loading: false, error: String(e.message ?? e) } }));
    }
  }, [sort]);

  useEffect(() => {
    gen.current += 1;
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

  return { levels, open, more };
}
