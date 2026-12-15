/**
 * useInitiativePaths.js (COMP-INITIATIVE-PATHS): the one client reading of GET /api/initiative-paths.
 *
 * Every component of a workspace (the home line, the Initiatives page, the Roadmap feature panel) shares one reading and one
 * request in flight. A failed refresh keeps the last good reading of this workspace and says so. A workspace change drops
 * the reading, and an answer that was asked for by a dropped reading is ignored, also after a switch back.
 *
 * 1. The shared reading
 * 2. The hook
 */
import { useCallback, useEffect, useState } from 'react';
import { wsFetch } from '../lib/wsFetch.js';

export const INITIATIVE_PATHS_URL = '/api/initiative-paths';
/** Default by comp-paths-build-opus, not owner-set: the reading scans several repositories, so it is polled slowly. */
export const INITIATIVE_POLL_MS = 120_000;

// ---- 1. The shared reading --------------------------------------------------------------------------------------------
const EMPTY = { data: null, error: null, loading: true };
let current = null; // {workspace, state, inflight, listeners}

function readingFor(workspace) {
  if (current?.workspace !== workspace) current = { workspace, state: EMPTY, inflight: null, listeners: new Set() };
  return current;
}

function publish(reading, state) {
  reading.state = state;
  for (const listener of reading.listeners) listener(state);
}

async function read(reading) {
  try {
    const res = await wsFetch(INITIATIVE_PATHS_URL);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'HTTP ' + res.status);
    const data = await res.json();
    if (typeof data?.state !== 'string') throw new Error('the answer is not an initiative reading');
    if (current === reading) publish(reading, { data, error: null, loading: false });
  } catch (e) {
    const why = String(e?.message ?? e);
    if (current !== reading) return;
    console.warn('[initiative-paths] WARNING the initiative reading failed (' + why + '): ' + (reading.state.data ? 'showing the last one' : 'nothing to show yet'));
    publish(reading, { ...reading.state, error: why, loading: false });
  }
}

/** One request at a time: a caller that asks while one is running waits for that one. */
function load(reading) {
  reading.inflight ??= read(reading).finally(() => { reading.inflight = null; });
  return reading.inflight;
}

/** Test seam: forget the shared reading. */
export function resetInitiativePaths() {
  current = null;
}

// ---- 2. The hook ------------------------------------------------------------------------------------------------------
/** -> {data, error, loading, refresh}. `error` beside `data` means the reading shown is the last good one. */
export function useInitiativePaths(workspace, { pollMs = INITIATIVE_POLL_MS } = {}) {
  const [held, hold] = useState(() => ({ workspace, state: readingFor(workspace).state }));
  useEffect(() => {
    const reading = readingFor(workspace);
    const listen = (state) => hold({ workspace, state });
    listen(reading.state);
    reading.listeners.add(listen);
    load(reading);
    const t = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(reading);
    }, pollMs);
    return () => {
      reading.listeners.delete(listen);
      clearInterval(t);
    };
  }, [workspace, pollMs]);
  const refresh = useCallback(() => load(readingFor(workspace)), [workspace]);
  // The first render after a switch still holds the last workspace's reading: it is not shown.
  return { ...(held.workspace === workspace ? held.state : EMPTY), refresh };
}
