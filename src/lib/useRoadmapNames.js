/**
 * useRoadmapNames.js: does this project's roadmap hold a feature the session items do not? With a shared roadmap store the
 * records live there only. Read when a link asks for a name nobody knows yet, one read for all names asked together, and
 * again after a change of page, so a record added meanwhile is found.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getWorkspaceId, wsFetch } from './wsFetch.js';

const NONE = { workspace: null, names: new Set() };

export default function useRoadmapNames(workspace, view) {
  const [known, setKnown] = useState(NONE);
  const place = workspace + ' ' + view;
  const asking = useRef({ place, asked: new Set(), queued: false });
  if (asking.current.place !== place) asking.current = { place, asked: new Set(), queued: false };
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  return useCallback((name) => {
    if (typeof name !== 'string' || !name || !workspace) return false;
    if (known.workspace === workspace && known.names.has(name)) return true;
    const ask = asking.current;
    if (ask.asked.has(name)) return false;
    ask.asked.add(name);
    if (ask.queued) return false;
    ask.queued = true;
    // Links ask while they are drawn, so the read starts after the drawing.
    queueMicrotask(async () => {
      ask.queued = false;
      if (getWorkspaceId() !== workspace) { ask.asked.clear(); return; }
      try {
        const res = await wsFetch('/api/roadmap/map/names');
        if (res.status === 404) return; // this project keeps no roadmap
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error || 'status ' + res.status);
        if (live.current && getWorkspaceId() === workspace && Array.isArray(body?.names)) setKnown({ workspace, names: new Set(body.names) });
      } catch (e) {
        console.warn('[links] WARNING the names on the roadmap could not be read, links to its features stay text:', e?.message ?? e);
      }
    });
    return false;
  }, [workspace, known, place]); // eslint-disable-line react-hooks/exhaustive-deps -- `place`: links ask again on another page
}
