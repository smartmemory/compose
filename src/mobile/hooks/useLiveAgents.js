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

async function apiJSON(url, opts = {}) {
  const res = await wsFetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch { /* */ }
  if (!res.ok) {
    const msg = (data && data.error) || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return data;
}

export function useLiveAgents() {
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [errorStatus, setErrorStatus] = useState(null);
  const fresh = useFreshness();
  const { opened, lost, wasRead } = fresh;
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
      setError(err.message);
      setErrorStatus(err.status ?? null);
    } finally {
      if (aliveRef.current && reading === sequence.current) setLoading(false);
    }
  }, [wasRead]);

  useRetryRead({ failed: Boolean(error), status: errorStatus, refetch, fresh });

  useEffect(() => {
    aliveRef.current = true;
    refetch();
    return () => { aliveRef.current = false; };
  }, [refetch]);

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

  return { agents, loading, error, refetch };
}
