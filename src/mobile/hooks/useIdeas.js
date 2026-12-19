/**
 * useIdeas — mobile-only hook for the ideabox.
 *
 * Fetches GET /api/ideabox via wsFetch; subscribes to /ws/vision and re-fetches
 * on `ideaboxUpdated`. Mutations are optimistic and roll back on error. Errors
 * surface via a lightweight toast queue exposed by the hook.
 *
 * Priority is stored server-side as 'P0' | 'P1' | 'P2' | '—'. The UI label
 * "Untriaged" maps to the dash.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { wsFetch } from '../../lib/wsFetch.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';

export const UNTRIAGED = '—';

async function apiJSON(url, opts = {}) {
  const res = await wsFetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const msg = (data && data.error) || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return data;
}

export function useIdeas() {
  const [workspace, setWorkspace] = useState(null);
  const [sourceReview, setSourceReview] = useState(null);
  const [ideas, setIdeas] = useState([]);
  const [killed, setKilled] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toasts, setToasts] = useState([]);

  const ideasRef = useRef(ideas);
  ideasRef.current = ideas;

  const pushToast = useCallback((kind, message) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts(ts => [...ts, { id, kind, message }]);
    setTimeout(() => {
      setToasts(ts => ts.filter(t => t.id !== id));
    }, 3500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts(ts => ts.filter(t => t.id !== id));
  }, []);

  const refetch = useCallback(async () => {
    try {
      const data = await apiJSON('/api/ideabox');
      setWorkspace(data?.roadmap?.workspace ?? null);
      setSourceReview(data?.sourceReview ? { ...data.sourceReview, workspace: data.roadmap?.workspace } : null);
      setIdeas(Array.isArray(data?.ideas) ? data.ideas : []);
      setKilled(Array.isArray(data?.killed) ? data.killed : []);
      setError(null);
    } catch (err) {
      setError(err.message);
      pushToast('error', `Failed to load ideas: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  // Initial fetch
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!alive) return;
      await refetch();
    })();
    return () => { alive = false; };
  }, [refetch]);

  // WS subscription to /ws/vision
  useEffect(() => {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return undefined;
    const handle = createReconnectingWS({
      url: () => visionWsUrl(),
      onMessage: (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'ideaboxUpdated') {
            refetch();
          }
        } catch { /* ignore */ }
      },
    });
    return () => {
      try { handle.close(); } catch { /* */ }
    };
  }, [refetch]);

  // ── Mutations (optimistic) ────────────────────────────────────────────────

  const createIdea = useCallback(async fields => {
    const { title, description, source, tags, cluster } = fields;
    if (!title || !title.trim()) {
      const err = new Error('title is required');
      pushToast('error', err.message);
      throw err;
    }
    const tempId = `tmp_${Date.now()}`;
    const optimistic = {
      id: tempId,
      num: 0,
      title: title.trim(),
      description: description || '',
      source: source || '',
      tags: Array.isArray(tags) ? tags : [],
      cluster: cluster || null,
      status: 'NEW',
      priority: UNTRIAGED,
      _pending: true,
    };
    setIdeas(prev => [optimistic, ...prev]);
    try {
      const created = await apiJSON('/api/ideabox/ideas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      // A replay may now belong to the killed list. Never move it back.
      if (created.replayed || !created.id) {
        setIdeas(prev => prev.filter(i => i.id !== tempId));
        await refetch();
      } else {
        setIdeas(prev => [created, ...prev.filter(i => i.id !== tempId && i.id !== created.id)]);
      }
      pushToast('ok', created.replayed ? 'Already saved' : 'Idea captured');
      return created;
    } catch (err) {
      setIdeas(prev => prev.filter(i => i.id !== tempId));
      pushToast('error', `Save unconfirmed · ${err.message}`);
      throw err;
    }
  }, [pushToast, refetch]);

  const promote = useCallback(async (id, { featureCode } = {}) => {
    const before = ideasRef.current;
    // Optimistic: tag as PROMOTED locally; WS refetch will reconcile to canonical
    setIdeas(prev => prev.map(i => (i.id === id ? { ...i, _promoting: true } : i)));
    try {
      const result = await apiJSON(`/api/ideabox/ideas/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureCode: featureCode || '' }),
      });
      pushToast('ok', `Promoted${result?.featureCode ? ` → ${result.featureCode}` : ''}`);
      // refetch to pick up canonical status string
      refetch();
      return result;
    } catch (err) {
      setIdeas(before);
      pushToast('error', `Promote failed: ${err.message}`);
      throw err;
    }
  }, [pushToast, refetch]);

  const kill = useCallback(async (id, { reason } = {}) => {
    const before = ideasRef.current;
    // Optimistic: remove from active list
    const target = before.find(i => i.id === id);
    setIdeas(prev => prev.filter(i => i.id !== id));
    if (target) setKilled(prev => [{ ...target, status: 'KILLED', reason: reason || '' }, ...prev]);
    try {
      const result = await apiJSON(`/api/ideabox/ideas/${encodeURIComponent(id)}/kill`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: reason || '' }),
      });
      pushToast('ok', 'Idea killed');
      refetch();
      return result;
    } catch (err) {
      setIdeas(before);
      // Rollback killed list — drop the just-added entry
      setKilled(prev => prev.filter(i => i.id !== id || i.status !== 'KILLED'));
      pushToast('error', `Kill failed: ${err.message}`);
      throw err;
    }
  }, [pushToast, refetch]);

  const setPriority = useCallback(async (id, priority) => {
    const valid = ['P0', 'P1', 'P2', UNTRIAGED];
    if (!valid.includes(priority)) {
      const err = new Error(`Invalid priority: ${priority}`);
      pushToast('error', err.message);
      throw err;
    }
    const before = ideasRef.current;
    setIdeas(prev => prev.map(i => (i.id === id ? { ...i, priority } : i)));
    try {
      const updated = await apiJSON(`/api/ideabox/ideas/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority }),
      });
      pushToast('ok', `Priority → ${priority === UNTRIAGED ? 'Untriaged' : priority}`);
      return updated;
    } catch (err) {
      setIdeas(before);
      pushToast('error', `Set priority failed: ${err.message}`);
      throw err;
    }
  }, [pushToast]);

  return {
    ideas,
    killed,
    loading,
    sourceReview, workspace,
    error,
    toasts,
    dismissToast,
    refetch,
    createIdea,
    promote,
    kill,
    setPriority,
  };
}
