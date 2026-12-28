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

import { useCallback, useMemo, useEffect, useState } from 'react';
import { ideaPromotionRequests } from '../../components/shared/ideaPromotionRequests.js';
import { changeLifecycle, editIdea, postComment } from '../../components/shared/ideaReviewRequests.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { RECONNECT_WITHIN_MS } from './useFreshness.js';
import { whyWords } from '../../lib/sourceWords.js';
import { needsPairing } from '../../components/shared/Refusal.jsx';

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
  const [roadmap, setRoadmap] = useState(null);
  const [sourceReview, setSourceReview] = useState(null);
  const [ideas, setIdeas] = useState([]);
  const [killed, setKilled] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [toasts, setToasts] = useState([]);


  const pushToast = useCallback((kind, message) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts(ts => [...ts, { id, kind, message }]);
    setTimeout(() => {
      setToasts(ts => ts.filter(t => t.id !== id));
    }, needsPairing(message) ? 10_000 : 3500); // with a link in it, it stays long enough to be tapped
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts(ts => ts.filter(t => t.id !== id));
  }, []);

  const refetch = useCallback(async () => {
    try {
      const data = await apiJSON('/api/ideabox');
      setRoadmap(data?.roadmap ?? null);
      setSourceReview(data?.sourceReview ? { ...data.sourceReview, workspace: data.roadmap?.workspace } : null);
      setIdeas(Array.isArray(data?.ideas) ? data.ideas : []);
      setKilled(Array.isArray(data?.killed) ? data.killed : []);
      setError(null);
    } catch (err) {
      setError(err.message);
      pushToast('error', `Could not load ideas. ${whyWords(err.message)}`.trim());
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
    let lost = false;
    const handle = createReconnectingWS({
      url: () => visionWsUrl(),
      maxBackoffMs: RECONNECT_WITHIN_MS,
      onOpen: () => { if (lost) { lost = false; refetch(); } },
      onClose: () => { lost = true; setLoading(false); setError('Connection lost. It refreshes by itself when the connection is back.'); },
      onGap: () => refetch(),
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

  const promotion = useMemo(() => ideaPromotionRequests(apiJSON, refetch), [refetch]);

  const kill = useCallback(async (idea, { reason } = {}) => {
    try {
      const result = await changeLifecycle(apiJSON, refetch, roadmap?.workspace, idea, 'kill', reason);
      pushToast('ok', 'Idea killed');
      return result;
    } catch (err) {
      pushToast('error', err.message);
      throw err;
    }
  }, [pushToast, refetch, roadmap?.workspace]);

  const setPriority = useCallback(async (idea, priority) => {
    const updated = await editIdea(apiJSON, refetch, roadmap?.workspace, idea, { priority });
    pushToast('ok', `Priority → ${priority === UNTRIAGED ? 'Untriaged' : priority}`);
    return updated;
  }, [pushToast, refetch, roadmap]);

  const addDiscussion = useCallback((id, message) =>
    postComment(apiJSON, refetch, id, message), [refetch]);

  return {
    ideas,
    killed,
    loading,
    sourceReview, roadmap, workspace: roadmap?.workspace,
    error,
    toasts,
    dismissToast,
    refetch,
    createIdea, addDiscussion,
    ...promotion,
    kill,
    setPriority,
  };
}
