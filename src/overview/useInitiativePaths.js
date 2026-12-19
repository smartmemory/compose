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
import { useCallback, useEffect, useMemo, useState } from 'react';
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
    const { revision } = reading;
    const url = revision == null ? INITIATIVE_PATHS_URL : INITIATIVE_PATHS_URL + '?revision=' + encodeURIComponent(revision);
    const res = await wsFetch(url);
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'HTTP ' + res.status);
    const data = await res.json();
    if (typeof data?.state !== 'string') throw new Error('the answer is not an initiative reading');
    const id = res.headers?.get?.('X-Compose-Initiative-Revision');
    if (revision != null && (!id || id !== revision)) throw new Error('The requested initiative reading could not be verified.');
    if (revision != null || current === reading) publish(reading, { data, id, error: null, loading: false });
  } catch (e) {
    const why = String(e?.message ?? e);
    if (reading.revision == null && current !== reading) return;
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
export function useInitiativePaths(workspace, { pollMs = INITIATIVE_POLL_MS, revision } = {}) {
  // Never replace another consumer's live reading when inspecting history.
  const held = useMemo(() => revision == null ? null : {
    workspace, revision, state: EMPTY, inflight: null, listeners: new Set(),
  }, [workspace, revision]);
  const [last, show] = useState(() => {
    const reading = held ?? readingFor(workspace);
    return { reading, state: reading.state };
  });
  useEffect(() => {
    // Switching workspaces also retires an old live request when the new
    // workspace opens directly on a held link.
    const live = readingFor(workspace);
    const reading = held ?? live;
    const listen = (state) => show({ reading, state });
    // Returning to live must wait for the new request. The cached answer
    // from before Hold may still look fresh enough to suggest a start.
    show((prior) => prior.reading === reading ? prior : { reading, state: EMPTY });
    reading.listeners.add(listen);
    load(reading);
    const t = held ? null : setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load(reading);
    }, pollMs);
    return () => {
      reading.listeners.delete(listen);
      if (t != null) clearInterval(t);
    };
  }, [workspace, pollMs, held]);
  const refresh = useCallback(() => load(held ?? readingFor(workspace)), [workspace, held]);
  const matches = held ? last.reading === held : last.reading.workspace === workspace && last.reading.revision == null;
  return { ...(matches ? last.state : EMPTY), held: !!held, refresh };
}
