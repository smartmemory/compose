/**
 * usePendingGates — fetches GET /api/vision/gates, refreshes on /ws/vision
 * `gateCreated`/`gateResolved` notifications. Returns the pending gates list.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { answeredFirstLine } from '../../lib/gateAnswered.js';
import { normalizeGateOutcome } from '../../../lib/gate-state.js';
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

export function usePendingGates() {
  const [gates, setGates] = useState([]);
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
      const data = await apiJSON('/api/vision/gates');
      if (!aliveRef.current || reading !== sequence.current) return;
      setGates(Array.isArray(data?.gates) ? data.gates : []);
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
          if (msg.type === 'gateCreated' || msg.type === 'gateResolved') {
            refetch();
          }
        } catch { /* */ }
      },
    });
    return () => {
      try { handle.close(); } catch { /* */ }
    };
  }, [refetch, opened, lost]);

  // Mutation: resolve via outcome enum approve|revise|kill
  const resolve = useCallback(async (id, { outcome, reason, summary, reviewVersion } = {}) => {
    if (!['approve', 'revise', 'kill'].includes(outcome)) {
      throw new Error(`outcome must be approve|revise|kill (got ${outcome})`);
    }
    // Server-side body: { outcome, comment, resolvedBy }. We map the UI's
    // "reason" + optional "summary" into the comment field.
    const commentParts = [];
    if (reason) commentParts.push(reason);
    if (summary) commentParts.push(summary);
    const comment = commentParts.join(' — ') || undefined;
    const body = { outcome, reviewVersion };
    if (comment) body.comment = comment;
    try {
      const data = await apiJSON(`/api/vision/gates/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (data?.alreadyResolved) throw Error(answeredFirstLine(data));
      if (reviewVersion && (data?.gateId !== id || data.reviewedVersion !== reviewVersion || normalizeGateOutcome(data.gateOutcome) !== normalizeGateOutcome(outcome)))
        throw Error('Decision unconfirmed. Refresh the gate before trying again.');
      return data;
    } finally {
      if (aliveRef.current) refetch();
    }
  }, [refetch]);

  return { gates, loading, error, refetch, resolve };
}
