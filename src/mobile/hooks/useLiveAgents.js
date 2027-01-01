/**
 * useLiveAgents — fetches GET /api/agents/tree, refreshes on /ws/vision
 * activity. Returns the spawned-agents list for the current session.
 *
 * Spawned agents are background subagents tracked by the registry; the
 * interactive session has its own surface (see useInteractiveSession).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { RECONNECT_WITHIN_MS, useFreshness, useRetryRead } from './useFreshness.js';

const RUNNING_POLL_MS = 5000;

async function apiJSON(url, opts = {}) {
  // Not reached: fetch itself failed (a TypeError), or the service worker says it did.
  const res = await wsFetch(url, opts).catch((error) => { throw Object.assign(error, { unreached: error instanceof TypeError }); });
  let data = null;
  try { data = await res.json(); } catch { /* */ }
  if (!res.ok) {
    const msg = (data && data.error) || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status, unreached: res.headers?.get?.('x-compose-unreached') === '1' });
  }
  return data;
}

export function useLiveAgents() {
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [errorStatus, setErrorStatus] = useState(null);
  const fresh = useFreshness();
  const { offlineRef, opened, unreached, lost, wasRead } = fresh;
  const sequence = useRef(0);
  const aliveRef = useRef(true);

  const refetch = useCallback(async () => {
    const reading = ++sequence.current;
    try {
      const data = await apiJSON('/api/agents/tree');
      if (!aliveRef.current || reading !== sequence.current) return;
      setAgents(Array.isArray(data?.agents) ? data.agents : []);
      setError(null);
      wasRead();
    } catch (err) {
      if (!aliveRef.current || reading !== sequence.current) return;
      if (err.unreached) unreached(); // no answer at all: what is on screen is an earlier state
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

  // The live channel can take long to notice that the network is gone, so look again while an agent runs, as Builds does.
  const running = agents.some((agent) => agent.status === 'running');
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => { if (!offlineRef.current) refetch(); }, RUNNING_POLL_MS);
    return () => clearInterval(timer);
  }, [running, refetch, offlineRef]);

  // WS subscription — agent-related events broadcast on /ws/vision
  useEffect(() => {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return undefined;
    const handle = createReconnectingWS({
      url: () => visionWsUrl(),
      maxBackoffMs: RECONNECT_WITHIN_MS,
      onOpen: () => {
        if (!aliveRef.current) return;
        opened();
        refetch();
      },
      onClose: () => {
        if (!aliveRef.current) return;
        sequence.current++;
        lost();
        setErrorStatus(null);
        setLoading(false);
        setError('Connection lost. Waiting to refresh.');
      },
      onGap: () => { if (aliveRef.current) refetch(); },
      onMessage: (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (!msg || !msg.type) return;
          // Refetch on agent-tree-affecting events
          if (
            msg.type === 'agentSpawned' ||
            msg.type === 'agentComplete' ||
            msg.type === 'agentKilled'
          ) {
            refetch();
          }
        } catch { /* */ }
      },
    });
    return () => {
      try { handle.close(); } catch { /* */ }
    };
  }, [refetch, opened, lost]);

  return { agents, loading, error, offline: fresh.offline, asOf: fresh.asOf, refetch };
}
