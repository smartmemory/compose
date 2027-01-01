/**
 * useActiveBuild — fetches GET /api/build/state, refreshes on /ws/vision
 * `buildState` notifications, and exposes startBuild / abortBuild mutations
 * that hit the sensitive endpoints with x-compose-token.
 *
 * Returns { active, others, loading, error, offline, asOf, startBuild, abortBuild, refetch }.
 *   offline     — the connection is lost: `active` is what was read at `asOf`, and nothing can be started or stopped
 *   active      — the most recent active-build.json contents (or null)
 *   others      — the builds that still run beside it (another feature or fix)
 *   startBuild  — ({ featureCode, mode, description, sourceRevision }) => Promise<result>
 *   abortBuild  — ({ featureCode }) => Promise<result>
 *
 * Builds of different items may run at the same time: `active` is the one that started last.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { startBuild as sendStart } from '../../lib/startBuild.js';
import { withComposeToken } from '../../lib/compose-api.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { isOpenBuild, isTerminalBuildStatus } from '../../lib/pipeline-steps.js';
import { OFFLINE_REFUSAL, RECONNECT_WITHIN_MS, useFreshness, useRetryRead } from './useFreshness.js';

async function apiJSON(url, opts = {}) {
  // Not reached: fetch itself failed (a TypeError), or the service worker says it did.
  const res = await wsFetch(url, opts).catch((error) => { throw Object.assign(error, { unreached: error instanceof TypeError }); });
  let data = null;
  try { data = await res.json(); } catch { /* */ }
  if (!res.ok) {
    const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.data = data;
    err.unreached = res.headers?.get?.('x-compose-unreached') === '1';
    throw err;
  }
  return data;
}

const STOPPING_POLL_MS = 2000;
const OPEN_POLL_MS = 5000;

export function useActiveBuild() {
  const [active, setActive] = useState(null);
  const [others, setOthers] = useState([]); // builds at work beside it
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [errorStatus, setErrorStatus] = useState(null);
  const aliveRef = useRef(true);
  const sequence = useRef(0);
  const fresh = useFreshness();
  const { offline, asOf, offlineRef, opened, unreached, lost, wasRead } = fresh;

  const refetch = useCallback(async () => {
    const reading = ++sequence.current;
    try {
      const data = await apiJSON('/api/build/state');
      if (!aliveRef.current || reading !== sequence.current) return;
      if (!data || !Object.hasOwn(data, 'state') || (data.state !== null && !data.state?.featureCode)) {
        throw new Error('Current build response unavailable');
      }
      setActive(data.state);
      setOthers(Array.isArray(data.others) ? data.others.filter((build) => !isTerminalBuildStatus(build.status)) : []);
      setError(null);
      wasRead();
    } catch (err) {
      if (!aliveRef.current || reading !== sequence.current) return;
      // No answer at all: the build on screen is an earlier state, and stays with that word on it.
      if (err.unreached) unreached();
      setError(err.message);
      setErrorStatus(err.status ?? null);
    } finally {
      if (aliveRef.current && reading === sequence.current) setLoading(false);
    }
  }, [wasRead, unreached]);
  useRetryRead({ failed: Boolean(error), status: errorStatus, refetch, fresh });

  useEffect(() => {
    aliveRef.current = true;
    refetch();
    return () => { aliveRef.current = false; };
  }, [refetch]);

  // The record does not change when the program of a build ends, stopped or killed from outside, so look again until it has.
  const shown = [active, ...others];
  const lookAgainMs = shown.some((build) => build?.status === 'stopping') ? STOPPING_POLL_MS : shown.some((build) => isOpenBuild(build?.status)) ? OPEN_POLL_MS : 0;
  useEffect(() => {
    if (!lookAgainMs) return undefined;
    const timer = setInterval(() => { if (!offlineRef.current) refetch(); }, lookAgainMs);
    return () => clearInterval(timer);
  }, [lookAgainMs, refetch, offlineRef]);

  // WS subscription — server broadcasts { type: 'buildState', ...state } when
  // active-build.json changes (server/index.js → fileWatcher.onBuildStateChanged).
  useEffect(() => {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return undefined;
    const handle = createReconnectingWS({
      url: () => visionWsUrl(),
      maxBackoffMs: RECONNECT_WITHIN_MS,
      onOpen: () => {
        opened();
        if (aliveRef.current && offlineRef.current) refetch();
      },
      onClose: () => {
        if (!aliveRef.current) return;
        sequence.current++; // an answer from before the loss must not pass for a new one
        setLoading(false);
        lost();
      },
      onGap: () => { if (aliveRef.current) refetch(); },
      onMessage: (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (!msg || !msg.type) return;
          if (msg.type === 'buildState' || msg.type === 'otherBuilds') {
            // Refetch authoritative state (broadcast may be partial).
            refetch();
          }
        } catch { /* */ }
      },
    });
    return () => {
      try { handle.close(); } catch { /* */ }
    };
  }, [refetch, opened, lost, offlineRef]);

  const startBuild = useCallback(async ({ featureCode, mode = 'feature', description = '', sourceRevision } = {}) => {
    if (!featureCode) throw new Error('featureCode required');
    if (offlineRef.current) throw new Error(OFFLINE_REFUSAL);
    try { return await sendStart({ featureCode, mode, description, sourceRevision }); } finally { refetch(); }
  }, [refetch, offlineRef]);

  const abortBuild = useCallback(async ({ featureCode, attempt } = {}) => {
    if (!featureCode) throw new Error('featureCode required');
    if (offlineRef.current) throw new Error(OFFLINE_REFUSAL);
    try {
      return await apiJSON('/api/build/abort', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ featureCode, attempt }),
      });
    } finally {
      refetch();
    }
  }, [refetch, offlineRef]);

  return { active, others, loading, error, offline, asOf, refetch, startBuild, abortBuild };
}
