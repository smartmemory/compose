/**
 * useIdeaboxStore — Zustand singleton for the ideabox feature.
 *
 * State: { ideas, killed, clusters, loading, error, selectedIdeaId, filters }
 * Actions: hydrate(), resetForProject(), addIdea(), promoteIdea(), killIdea(), setPriority(), updateFilters()
 *
 * Hydrates via GET /api/ideabox.
 * Subscribes to WS 'ideaboxUpdated' messages via the vision store's WS — but since
 * ideabox has its own WS channel we poll the vision WS for the message type and
 * re-hydrate. For independence we attach our own lightweight WS listener.
 */

import { create } from 'zustand';
import { ideaPromotionRequests } from '../shared/ideaPromotionRequests.js';
import { changeLifecycle, editIdea, postComment } from '../shared/ideaReviewRequests.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { announceChannelClosed } from '../../lib/compose-api.js';
import { PAGE_PROJECT_CHANGED } from '../../lib/pageProject.js';

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function apiFetch(url, opts = {}) {
  const res = await wsFetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// ---------------------------------------------------------------------------
// WS (reuse existing vision WS for ideaboxUpdated messages)
// ---------------------------------------------------------------------------

let _wsListener = null;

function attachWSListener(onMessage) {
  // The vision WS at /ws/vision already broadcasts ideaboxUpdated.
  // We subscribe to window-level custom events dispatched by visionMessageHandler,
  // OR we open a lightweight listener on the same endpoint.
  // To avoid double-WS, we dispatch a custom DOM event from the visionMessageHandler
  // — but that requires patching it. Instead, open our own WS and close on hot reload.
  if (_wsListener) return; // already attached

  const ws = new WebSocket(visionWsUrl());
  _wsListener = ws;

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'ideaboxUpdated') {
        onMessage(msg);
      }
    } catch {
      // ignore
    }
  };

  ws.onclose = () => {
    _wsListener = null;
    announceChannelClosed();
    // Reconnect after a delay if not disposed
    setTimeout(() => {
      if (!_wsDisposed) attachWSListener(onMessage);
    }, 3000);
  };

  ws.onerror = () => {};
}

let _wsDisposed = false;
// The channel belongs to the project it was opened for: closed here, it opens again for the page's new one.
if (typeof window !== 'undefined') window.addEventListener?.(PAGE_PROJECT_CHANGED, () => _wsListener?.close());

// ---------------------------------------------------------------------------
// Zustand store
// ---------------------------------------------------------------------------

/** One entry without an id would break every page that lists ideas: it is left out here, once, and counted. */
function readableIdeas({ ideas, killed }) {
  let unreadable = 0;
  const readable = (list) => (Array.isArray(list) ? list : []).filter((idea) => {
    if (idea && typeof idea.id === 'string' && idea.id) return true;
    unreadable++;
    console.warn('[ideabox] an entry could not be read:', idea);
    return false;
  });
  return { ideas: readable(ideas), killed: readable(killed), unreadable };
}

export const useIdeaboxStore = create((set, get) => {
  let projectGeneration = 0;

  // Hydrate on store creation
  setTimeout(() => get().hydrate(), 0);

  // Attach WS listener for live updates
  setTimeout(() => {
    attachWSListener(() => {
      get().hydrate();
    });
  }, 500);

  return {
    // ── State ───────────────────────────────────────────────────────────────
    roadmap: null, sourceReview: null,
    ideas: [],
    killed: [],
    clusters: [],
    unreadable: 0,
    /** True once the ideas of this project were read. Until then an empty list says nothing about them. */
    known: false,
    loading: false,
    error: null,
    selectedIdeaId: null,
    filters: {
      tag: '',
      status: '',
      priority: '',
      search: '',
    },

    // ── Actions ─────────────────────────────────────────────────────────────

    hydrate: async () => {
      const generation = projectGeneration;
      set({ loading: true, error: null });
      try {
        const data = await apiFetch('/api/ideabox');
        if (generation !== projectGeneration) return;
        const { ideas, killed, unreadable } = readableIdeas(data);
        set({ sourceReview: data.sourceReview ?? null, roadmap: data.roadmap ?? null, ideas, killed, unreadable, known: true, clusters: data.clusters || [], loading: false });
      } catch (err) {
        if (generation !== projectGeneration) return;
        set({ error: err.message, loading: false });
      }
    },

    resetForProject: () => {
      projectGeneration++;
      set({
        roadmap: null, sourceReview: null, ideas: [], killed: [], clusters: [], unreadable: 0, known: false, loading: false, error: null,
        selectedIdeaId: null,
        filters: { tag: '', status: '', priority: '', search: '' },
      });
      return get().hydrate();
    },

    addIdea: async (fields) => {
      const result = await apiFetch('/api/ideabox/ideas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      // Server will broadcast ideaboxUpdated; hydrate immediately too
      await get().hydrate();
      return result;
    },

    ...ideaPromotionRequests(apiFetch, () => get().hydrate()),

    killIdea: (idea, reason) =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'kill', reason),

    setPriority: (idea, priority) => get().updateIdea(idea, { priority }),

    resurrectIdea: idea =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'resurrect'),

    setIdeaAside: (idea, reason) =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'set-aside', reason),

    reopenIdea: idea =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'reopen'),

    markDuplicate: (idea, of) =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'duplicate', of),

    unmarkDuplicate: idea =>
      changeLifecycle(apiFetch, get().hydrate, get().roadmap?.workspace, idea, 'not-duplicate'),

    addDiscussion: (id, message) => postComment(apiFetch, get().hydrate, id, message),

    updateIdea: (idea, fields) => editIdea(apiFetch, get().hydrate, get().roadmap?.workspace, idea, fields),

    setSelectedIdea: (id) => set({ selectedIdeaId: id }),

    updateFilters: (patch) => set(s => ({ filters: { ...s.filters, ...patch } })),

    clearFilters: () => set({
      filters: { tag: '', status: '', priority: '', search: '' },
    }),
  };
});

// ── HMR teardown ─────────────────────────────────────────────────────────────

function teardown() {
  _wsDisposed = true;
  if (_wsListener) {
    _wsListener.onclose = null;
    _wsListener.close();
    _wsListener = null;
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(teardown);
}
