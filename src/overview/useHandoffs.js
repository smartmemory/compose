// COMP-WORK-RECOVERY-1 · The host remounts on workspace change. Retain the last good reading on transient failures only.
import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../lib/wsFetch.js';
import { EFFORTS_POLL_MS } from '../components/first/useEfforts.js';

const EMPTY = { items: [], records: [], stale: false };

// Check the server's scope before exposing any title, reason or evidence.
export function handoffReading(data, workspace) {
  if ((data?.workspace && data.workspace !== workspace) || !Array.isArray(data?.items) || !Number.isFinite(Date.parse(data.asOf)) ||
      data.items.some((item) => item?.subject?.workspace !== workspace || !item.attempt ||
        !Array.isArray(item.history) || item.history.some((event) => !event?.attempt || typeof event.op !== 'string'))) {
    throw new Error('Invalid handoff reading');
  }
  return { project:data.project, roadmapProject:data.roadmapProject ?? data.project, mayRequest:data.mayRequest===true, records:data.records ?? [], canFile:data.canFile === true, editor: data.editor === true, items: data.items, asOf: data.asOf, monitored: data.monitored, checkFailed: data.checkFailed === true, workspace, stale: false };
}

// A manual refresh replaces any pending read. A late response cannot restore a discarded scope.
export function useHandoffs(workspace) {
  const [reading, set] = useState(EMPTY);
  const pending = useRef(null);
  const refresh = useCallback(async () => {
    if (!workspace) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    try {
      const res = await wsFetch('/api/work-control', { headers:{'X-Compose-Workspace-Id':workspace}, signal, cache: 'no-store' });
      if (signal.aborted) return;
      if ([401, 403, 404, 409].includes(res.status)) return set(EMPTY);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      if (signal.aborted) return;
      if (body.configured === false) return set({ ...EMPTY, workspace, off: true }); // work control is off here: there are no assignments to miss
      const next = handoffReading(body, workspace);
      if (!signal.aborted) set(next);
    } catch {
      if (!signal.aborted) set(old => old.workspace === workspace
        ? { ...old, stale: true } : { ...EMPTY, workspace, stale: true });
    }
  }, [workspace]);
  useEffect(() => {
    if (!workspace) return;
    refresh();
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') refresh();
    }, EFFORTS_POLL_MS);
    return () => {
      pending.current?.abort();
      clearInterval(timer);
    };
  }, [workspace, refresh]);
  return { ...(reading.workspace === workspace ? reading : EMPTY), refresh };
}
