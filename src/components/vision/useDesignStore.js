import { create } from 'zustand';
import { buildDraftDoc, buildTopicOutline } from './designSessionState.js';
import { getWorkspaceId, wsFetch } from '../../lib/wsFetch.js';
import { streamUrl } from '../../lib/wsUrl.js';
import { announceChannelClosed } from '../../lib/compose-api.js';
import { designVersion } from '../../../lib/design-version.js';

/**
 * useDesignStore — Zustand singleton store for design sessions.
 *
 * COMP-DESIGN-1: Thin glue between React components and the design session
 * server endpoints. Pure logic lives in designSessionState.js; this store
 * handles fetch calls, SSE streaming, and optimistic UI updates.
 */

// Module-level SSE singleton (survives Vite HMR, same pattern as AgentStream.jsx)
const _sse = {
  es: null,          // EventSource instance
  reconnectTimer: null,
  last: null,        // number of the last event this page has, of the design it shows
  turn: 0,           // counts changes of the open design, so a late answer about an earlier one is dropped
};
const _asked = { earlier: 0, open: 0 }; // counts these questions, so only the newest one is answered

/** Asked now, true later while `name` was not asked again and the same project is open. */
function newest(name) {
  const mine = ++_asked[name];
  const project = getWorkspaceId();
  return () => mine === _asked[name] && project === getWorkspaceId();
}

const CLOSED = 2; // EventSource.CLOSED
const AGAIN_MS = 3000;
const NOTICES = {
  missed: 'This page was not connected for a while and not everything could be sent again. The design was loaded again and shows what is saved.',
  typedSince: 'The design is complete. What you typed while it was being completed is not in the written document. It is kept in this browser: "Show my text" beside the document shows it.',
  opened: 'This design was open already, so no new one was started. It is shown now.',
  'new-design': 'A new design was started here. It is shown now, the one before is under "Earlier designs".',
};

// A draft a person edited is kept per design in the browser, so a reload or a look at another design does not lose it.
const draftKey = (session) => (session?.id ? `compose:designDraft:${session.id}` : null);
function readEditedDraft(session) {
  try { return localStorage.getItem(draftKey(session)) ?? null; } catch { return null; }
}
function keepEditedDraft(session, text) {
  const key = draftKey(session);
  if (!key) return;
  try {
    if (text == null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
  } catch (err) {
    console.warn('[design] the edited draft is only kept until this page is closed:', err.message);
  }
}

/** Where the page remembers the open design: one place for each project. */
const openKey = () => `compose:designSession:${getWorkspaceId() ?? ''}`;
/** The page opens this design again after a reload, and when the person comes back to this project. */
function rememberOpen(scope, featureCode) {
  try { localStorage.setItem(openKey(), JSON.stringify({ scope, featureCode })); } catch { /* storage is off: a reload opens the product's */ }
}

/** The server's own words about a refused request, else the fallback. */
async function errorText(res, fallback) {
  const body = await res.json().catch(() => null);
  return body?.error || fallback;
}

/** Whether the design a request was made on is still the one on the page. The answer about another one changes nothing here. */
const isOpen = (get, asked) => get().session?.id === asked.id;

/** The design a request is made on, so the server can refuse one that was made on an older version. */
const madeOn = (state) => ({ designId: state.session.id, designVersion: designVersion(state.decisions) });

/**
 * A refused request. When the design is not the one this page showed, the stored one is shown, with the server's words above it.
 * Else only the message that was not saved goes away. Answers false: nothing was saved.
 */
async function refused(set, get, asked, res, fallback, message) {
  const body = await res.json().catch(() => null);
  if (!isOpen(get, asked)) return false;
  const error = body?.error || fallback;
  if (body?.code === 'DESIGN_CHANGED') await get().hydrate();
  set((s) => ({ messages: s.messages.filter((m) => m !== message), status: s.status === 'complete' ? 'complete' : 'active', error }));
  return false;
}

/** The stored messages and decisions after a change, with the author and version the server gave them. */
function savedState(state, saved) {
  if (!saved || state.session?.id !== saved.id) return {};
  const decisions = saved.decisions || [];
  // An answer that came in meanwhile is not taken away by an older list.
  const messages = (saved.messages || []).length >= state.messages.length ? saved.messages : state.messages;
  return storedState(state, messages, decisions);
}

function storedState(state, messages, decisions) {
  return {
    messages,
    decisions,
    topicOutline: buildTopicOutline(messages, decisions),
    ...(!state.docManuallyEdited && { draftDoc: buildDraftDoc(messages, decisions) }),
  };
}

const useDesignStore = create((set, get) => ({
  // State
  session: null,
  messages: [],
  decisions: [],
  status: 'idle',       // 'idle' | 'active' | 'streaming' | 'complete'
  error: null,
  notice: null,         // what a person should know, nothing went wrong
  streamingMessage: null, // partial message being streamed
  scope: null,
  featureCode: null,
  designDocPath: null,
  draftDoc: '',
  docManuallyEdited: false,
  researchItems: [],
  topicOutline: [],
  choice: null,         // { scope, featureCode, completedAt }: the finished design that was asked for, until the person opens it or starts another
  earlierDesigns: [],   // completed designs a newer one took the place of, newest first

  // Actions
  loadEarlierDesigns: async () => {
    const current = newest('earlier');
    try {
      const res = await wsFetch('/api/design/earlier');
      if (res.ok === false) throw new Error(await errorText(res, 'Earlier designs could not be read.'));
      const { designs } = await res.json();
      if (current()) set({ earlierDesigns: designs || [] });
    } catch (err) {
      if (!current()) return;
      set(s => ({ earlierDesigns: [], error: s.error || err.message }));
    }
  },

  hydrate: async (scope, featureCode) => {
    const opened = get().scope !== null; // a page that has just been opened shows nothing of what was there before
    // If scope not provided, try store state first (tab switch), then localStorage (page reload)
    if (!scope) {
      const storeScope = get().scope;
      if (storeScope) {
        scope = storeScope;
        featureCode = get().featureCode || null;
      } else {
        try {
          const saved = JSON.parse(localStorage.getItem(openKey()) || '{}');
          scope = saved.scope || 'product';
          featureCode = saved.featureCode || null;
        } catch { scope = 'product'; }
      }
    }
    // Capture manual edit state before resetting — we need it after the async fetch
    const prevDocManuallyEdited = get().docManuallyEdited;
    const prevDraftDoc = get().draftDoc;
    const prevSessionId = get().session?.id;
    const prevResearchItems = get().researchItems || [];
    // What the channel brings from here on is in the answer already, or comes after it.
    get().disconnectSSE();
    const turn = _sse.turn;
    // The design that is on the page stays there until the answer is in. Another one makes room at once.
    const shown = get().session;
    const again = opened && shown && shown.scope === scope && (shown.featureCode ?? null) === (featureCode ?? null);
    if (!again) set({ choice: null, session: null, messages: [], decisions: [], status: 'idle', error: null, streamingMessage: null, designDocPath: null, scope, featureCode, draftDoc: '', docManuallyEdited: false, researchItems: [], topicOutline: [] });

    const query = scope === 'feature' && featureCode
      ? `?scope=feature&featureCode=${featureCode}`
      : `?scope=${scope}`;

    try {
      const res = await wsFetch(`/api/design/session${query}`);
      if (res.ok === false) throw new Error(await errorText(res, 'The saved design could not be read.'));
      const { session, stream } = await res.json();
      if (turn !== _sse.turn) return; // another design was opened meanwhile
      _sse.last = stream?.cursor ?? null;
      if (session) {
        // The edited draft belongs to one design. It never moves to another one.
        const sameDesign = !prevSessionId || prevSessionId === session.id;
        const editedDraft = prevDocManuallyEdited && sameDesign ? prevDraftDoc : readEditedDraft(session);
        const msgs = session.messages || [];
        const decs = session.decisions || [];
        const draftDoc = buildDraftDoc(msgs, decs);
        const topicOutline = buildTopicOutline(msgs, decs);
        set({
          session,
          messages: msgs,
          decisions: decs,
          status: session.status === 'complete' ? 'complete' : (stream?.working ? 'streaming' : 'active'),
          error: null,
          // The answer that is being written, as far as it is
          streamingMessage: stream?.reply ? { role: 'assistant', type: 'text', timestamp: new Date().toISOString(), ...stream.reply } : null,
          scope,
          featureCode,
          draftDoc: editedDraft ?? draftDoc,
          docManuallyEdited: editedDraft != null,
          topicOutline,
          researchItems: sameDesign ? prevResearchItems : [],
        });
        // Connect SSE after state is set so scope/featureCode are correct
        get().connectSSE();
      } else {
        // No session — reset everything so stale state doesn't linger
        set({ session: null, messages: [], decisions: [], status: 'idle', error: null, streamingMessage: null, scope, featureCode, draftDoc: '', docManuallyEdited: false, researchItems: [], topicOutline: [] });
      }
    } catch (err) {
      if (turn !== _sse.turn) return;
      set({ error: err.message });
      // Without the answer the stream would go on with a gap, so the design is asked for again.
      if (again) _sse.reconnectTimer = setTimeout(() => get().hydrate(scope, featureCode), AGAIN_MS);
    }
  },

  /** Go to the design of the product or of a feature: the open one, else a new one. A finished one is offered beside a new one. */
  openDesign: async (scope, featureCode = null) => {
    const current = newest('open');
    try {
      const query = scope === 'feature' ? `?scope=feature&featureCode=${encodeURIComponent(featureCode)}` : `?scope=${scope}`;
      const res = await wsFetch(`/api/design/session${query}`);
      if (res.ok === false) throw new Error(await errorText(res, 'The saved design could not be read.'));
      const { session } = await res.json();
      if (!current()) return;
      set({ notice: null, choice: null });
      if (!session) return await get().startSession(scope, featureCode);
      if (session.status === 'complete') { set({ error: null, choice: { scope, featureCode, completedAt: session.completedAt ?? null } }); return; }
      rememberOpen(scope, featureCode);
      await get().hydrate(scope, featureCode);
    } catch (err) {
      if (current()) set({ error: err.message });
    }
  },

  /** The finished design of the choice. */
  openFinished: async () => {
    const { choice } = get();
    if (!choice) return;
    set({ choice: null });
    rememberOpen(choice.scope, choice.featureCode);
    await get().hydrate(choice.scope, choice.featureCode);
  },

  /** A new design where a finished one is. The finished one is kept by the server and listed under the earlier designs. */
  startAnother: async (scope, featureCode = null) => {
    if (!await get().startSession(scope, featureCode)) return;
    set({ notice: `A new design of ${featureCode || 'the product'} was started. The finished one is kept under "Earlier designs".` });
  },

  dismissChoice: () => set({ choice: null }),

  /** Answers true when a new design was started. */
  startSession: async (scope = 'product', featureCode = null) => {
    // The channel belongs to one design. When no new one starts, the open one goes on where it was.
    get().disconnectSSE();
    const turn = _sse.turn;
    const goOn = () => { if (turn === _sse.turn && get().session) get().connectSSE(); };
    try {
      const res = await wsFetch(`/api/design/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, featureCode }),
      });
      if (!res.ok) {
        const { error, code } = await res.json();
        if (turn !== _sse.turn) return false;
        // It was started meanwhile, on another page: go to it instead of refusing.
        if (code === 'DESIGN_ACTIVE') {
          rememberOpen(scope, featureCode);
          await get().hydrate(scope, featureCode);
          const { session } = get();
          if (session?.scope === scope && (session.featureCode ?? null) === (featureCode ?? null)) set({ choice: null, notice: NOTICES.opened });
          return false;
        }
        set({ error });
        goOn();
        return false;
      }
      const { session, stream } = await res.json();
      if (turn !== _sse.turn) return false; // another design was opened meanwhile
      _sse.last = stream?.cursor ?? null;
      rememberOpen(scope, featureCode);
      set({
        session,
        messages: session.messages || [],
        decisions: session.decisions || [],
        status: 'active',
        error: null,
        notice: null,
        choice: null,
        scope,
        featureCode,
        // Nothing of the design that was open before belongs to this one.
        streamingMessage: null,
        designDocPath: null,
        draftDoc: '',
        docManuallyEdited: false,
        researchItems: [],
        topicOutline: [],
      });
      get().connectSSE();
      return true;
    } catch (err) {
      if (turn !== _sse.turn) return false;
      set({ error: err.message });
      goOn();
      return false;
    }
  },

  /** Answers false when the message was not saved, so the page can give the text back. */
  sendMessage: async (content) => {
    const { session } = get();
    if (!session) return false;
    const scope = session.scope;
    const featureCode = session.featureCode;

    // Optimistic update — set status to 'streaming' immediately to disable input
    const humanMsg = { role: 'human', type: 'text', content, timestamp: new Date().toISOString(), sending: true };
    const on = madeOn(get());
    set(s => ({ messages: [...s.messages, humanMsg], status: 'streaming', error: null, notice: null }));

    try {
      const res = await wsFetch(`/api/design/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, featureCode, type: 'text', content, ...on }),
      });
      if (!res.ok) return await refused(set, get, session, res, 'The message could not be sent.', humanMsg);
      const { session: saved } = await res.json();
      set((s) => savedState(s, saved));
      return true;
    } catch (err) {
      if (isOpen(get, session)) set((s) => ({ messages: s.messages.filter((m) => m !== humanMsg), status: 'active', error: err.message }));
      return false;
    }
  },

  selectCard: async (cardId, comment = null, messageIndex = null, questionIndex = null) => {
    const { session } = get();
    if (!session) return false;

    // Optimistic update — set status to 'streaming' immediately to disable input
    const humanMsg = { role: 'human', type: 'card_select', content: { cardId, comment }, timestamp: new Date().toISOString(), sending: true };
    const on = madeOn(get());
    set(s => ({ messages: [...s.messages, humanMsg], status: 'streaming', error: null, notice: null }));

    try {
      const res = await wsFetch(`/api/design/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: session.scope, featureCode: session.featureCode, type: 'card_select', cardId, comment, messageIndex, ...(questionIndex !== null && { questionIndex }), ...on }),
      });
      if (!res.ok) return await refused(set, get, session, res, 'The choice could not be sent.', humanMsg);
      // The choice is saved, so the document shows it now and not only after the agent has answered.
      const { session: saved } = await res.json();
      set((s) => savedState(s, saved));
      return true;
    } catch (err) {
      if (isOpen(get, session)) set((s) => ({ messages: s.messages.filter((m) => m !== humanMsg), status: 'active', error: err.message }));
      return false;
    }
  },

  reviseDecision: async (decisionIndex) => {
    const { session } = get();
    if (!session) return;

    // Get the decision being revised
    const decision = get().decisions[decisionIndex];
    if (!decision || decision.superseded) return;

    try {
      // Mark the decision as superseded on the server
      const reviseRes = await wsFetch(`/api/design/revise`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: session.scope,
          featureCode: session.featureCode,
          decisionIndex,
          ...madeOn(get()),
        }),
      });
      if (!reviseRes.ok) {
        await refused(set, get, session, reviseRes, 'The decision could not be changed.');
        return;
      }
      // Server atomically supersedes the decision, appends a re-ask message,
      // and dispatches the agent — no second client request needed.

      // Re-hydrate to pick up the server-side state changes (preserve current scope)
      if (isOpen(get, session)) get().hydrate(session.scope, session.featureCode);
    } catch (err) {
      if (isOpen(get, session)) set({ error: err.message });
    }
  },

  completeDesign: async () => {
    const { session, draftDoc } = get();
    if (!session) return;

    set({ status: 'summarizing' });
    try {
      const body = { scope: session.scope, featureCode: session.featureCode, ...madeOn(get()) };
      if (draftDoc) body.draftDoc = draftDoc;
      const res = await wsFetch(`/api/design/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        await refused(set, get, session, res, 'The design could not be completed.');
        return;
      }
      const data = await res.json();
      // It is saved with the design now. What was typed since then is not, so it stays in the browser.
      if (readEditedDraft(session) === draftDoc) keepEditedDraft(session, null);
      if (!isOpen(get, session)) return;
      const nextState = { session: data.session, status: 'complete', designDocPath: data.designDocPath || null };
      if (data.error) {
        nextState.error = data.error;
      }
      if (get().draftDoc === draftDoc) nextState.docManuallyEdited = false; // it is the document now, not a draft beside it
      else if (get().docManuallyEdited) nextState.notice = NOTICES.typedSince;
      set(nextState);
    } catch (err) {
      if (isOpen(get, session)) set({ error: err.message, status: 'active' });
    }
  },

  requestReview: async () => {
    const { session, reviewing } = get();
    if (session?.scope !== 'feature' || session.status !== 'complete' || reviewing === session.id) return;
    const body = { scope: session.scope, featureCode: session.featureCode, ...madeOn(get()) };
    set({ reviewing: session.id, error: null });
    try {
      const res = await wsFetch('/api/design/review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) return await refused(set, get, session, res, 'Could not request a review.');
      const review = await res.json();
      if (!isOpen(get, session)) return;
      const notice = {
        pending: 'The saved document is waiting for review in Decisions.',
        resolved: 'This design has already been reviewed.',
        expired: 'This review expired. Check Decisions for a newer review before continuing.',
      }[review.status];
      if (notice) set({ notice });
      else set({ error: 'Could not confirm the review. Check Decisions before advancing.' });
    } catch (err) {
      if (isOpen(get, session)) set({ error: err.message });
    } finally {
      if (get().reviewing === session.id) set({ reviewing: null });
    }
  },

  connectSSE: () => {
    if (_sse.es) return; // already connected

    const { scope, featureCode } = get();
    const params = new URLSearchParams({ scope: scope || 'product' });
    if (featureCode) params.set('featureCode', featureCode);
    if (_sse.last) params.set('after', _sse.last);
    const base = streamUrl('/api/design/stream');
    // streamUrl may already carry ?token= in remote modes — join accordingly.
    const sep = base.includes('?') ? '&' : '?';
    const es = new EventSource(`${base}${sep}${params}`);
    _sse.es = es;

    /** Listen for one kind of event. Its number is kept, so this page can ask for what comes after it. */
    const on = (type, handle) => es.addEventListener(type, (e) => {
      if (_sse.es !== es) return; // the design this channel was for is not open any more
      if (e.lastEventId) _sse.last = e.lastEventId;
      handle(e);
    });

    // A message was saved, from this page or another one: the stored one takes the place of the one that was being sent.
    on('ack', (e) => {
      const { messageCount, message, decisions } = JSON.parse(e.data || '{}');
      if (message && messageCount - 1 > get().messages.length) { get().hydrate(); return; }
      set((s) => {
        if (!message) return { status: 'streaming' };
        const messages = [...s.messages];
        messages[messageCount - 1] = message;
        return { status: 'streaming', ...storedState(s, messages, decisions || s.decisions) };
      });
    });

    // The design changed in a way that is read again: a decision taken back, or completed on another page.
    on('revision', () => { get().hydrate(); });
    on('complete', () => { if (get().status !== 'summarizing') get().hydrate(); });

    // Not everything could be sent again, or another design took this place.
    on('reload', (e) => {
      const { reason } = JSON.parse(e.data);
      set({ notice: NOTICES[reason] ?? NOTICES.missed });
      get().hydrate();
    });

    on('text', (e) => {
      const data = JSON.parse(e.data);
      set(s => {
        // If we're not already streaming, create a new assistant message
        if (!s.streamingMessage) {
          return {
            status: 'streaming',
            streamingMessage: { role: 'assistant', type: 'text', content: data.content, timestamp: new Date().toISOString(), author: data.author, item: data.item, about: data.about },
          };
        }
        // Append to existing streaming message
        return {
          status: 'streaming',
          streamingMessage: { ...s.streamingMessage, content: s.streamingMessage.content + data.content },
        };
      });
    });

    on('decision', (e) => {
      const data = JSON.parse(e.data);
      set(s => ({
        status: 'streaming',
        streamingMessage: s.streamingMessage
          ? { ...s.streamingMessage, type: 'decision', decisionData: data }
          : { role: 'assistant', type: 'decision', content: '', decisionData: data, timestamp: new Date().toISOString() },
      }));
    });

    on('done', () => {
      set(s => {
        const newMessages = s.streamingMessage
          ? [...s.messages, s.streamingMessage]
          : s.messages;
        return {
          messages: newMessages,
          streamingMessage: null,
          status: 'active',
        };
      });
      // Re-hydrate to get server-side state (decisions recorded by server)
      // hydrate() will rebuild draftDoc and topicOutline respecting docManuallyEdited
      get().hydrate();
    });

    on('research', (e) => {
      const data = JSON.parse(e.data);
      set(s => ({
        researchItems: [
          ...s.researchItems,
          { id: data.id, tool: data.tool, input: data.input, timestamp: data.timestamp, summary: null },
        ],
      }));
    });

    on('research_result', (e) => {
      const data = JSON.parse(e.data);
      set(s => {
        // Match by unique tool-use ID for reliable correlation
        const items = [...s.researchItems];
        const idx = data.id ? items.findIndex(i => i.id === data.id) : -1;
        if (idx !== -1) {
          items[idx] = { ...items[idx], summary: data.summary };
        }
        return { researchItems: items };
      });
    });

    // Server-sent error event (agent failure) — clear streaming state and surface error
    on('error', (e) => {
      if (e.data === undefined) return; // the connection itself, below
      let message = 'Agent error';
      try { message = JSON.parse(e.data).message || message; } catch { /* no words came with it */ }
      set({ status: 'active', streamingMessage: null, error: message });
    });

    // The connection broke. The browser connects again by itself and names the last number it has. When it gives up, this does.
    es.onerror = (e) => {
      if (e?.data !== undefined || _sse.es !== es) return;
      announceChannelClosed();
      if (es.readyState !== CLOSED) return;
      _sse.es = null;
      clearTimeout(_sse.reconnectTimer);
      _sse.reconnectTimer = setTimeout(() => get().connectSSE(), AGAIN_MS);
    };
  },

  disconnectSSE: () => {
    _sse.turn += 1;
    if (_sse.es) {
      _sse.es.close();
      _sse.es = null;
    }
    if (_sse.reconnectTimer) {
      clearTimeout(_sse.reconnectTimer);
      _sse.reconnectTimer = null;
    }
  },

  dismissNotice: () => set({ notice: null }),

  reset: () => {
    get().disconnectSSE();
    _sse.last = null;
    try { localStorage.removeItem(openKey()); } catch {}
    set({ session: null, choice: null, messages: [], decisions: [], status: 'idle', error: null, notice: null, streamingMessage: null, scope: null, featureCode: null, designDocPath: null, draftDoc: '', docManuallyEdited: false, researchItems: [], topicOutline: [] });
  },

  updateDraftDoc: (text) => {
    set({ draftDoc: text, docManuallyEdited: true });
    keepEditedDraft(get().session, text);
  },

  resetDocEdited: () => {
    const { messages, decisions } = get();
    const draftDoc = buildDraftDoc(messages, decisions);
    set({ draftDoc, docManuallyEdited: false });
    keepEditedDraft(get().session, null);
  },
}));

export { useDesignStore };
