import { create } from 'zustand';
import { normalizeGateOutcome } from '../../../lib/gate-state.js';
import { gateReadback } from '../../lib/gateReceipt.js';
import YAML from 'yaml';
import { handleVisionMessage, readableItem } from './visionMessageHandler.js';
import { receiveBuild, refreshBuilds } from './buildReadings.js';
import { composeGateRef, gateRefKey } from '../cockpit/notify/gatePublishers.js';
import { wsFetch, getWorkspaceId } from '../../lib/wsFetch.js';
import { guardUnsaved } from '../../lib/unsavedGuard.js';
import { createSettingsWrites } from '../../lib/settingsWrites.js';
import { notify } from '../cockpit/NotificationBar.jsx';
import { fieldsOf, refusedForChange } from '../../lib/itemEdit.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import {
  specToModel,
  keepBuiltInContract,
  flowSteps,
  listEditableFlows,
  validateFlow,
  renameStep as renameStepInModel,
  canDeleteStep,
  deleteStep as deleteStepInModel,
  addDependency as addDependencyInModel,
  removeDependency as removeDependencyInModel,
  wouldCreateCycle,
  addContract as addContractInModel,
  renameContract as renameContractInModel,
  deleteContract as deleteContractInModel,
  canDeleteContract,
  setContractField as setContractFieldInModel,
  removeContractField as removeContractFieldInModel,
  renameContractField as renameContractFieldInModel,
  collapseToSubflow,
} from '../../lib/pipeline-model.js';
import { serializeSpec, hashText, estimateChatTokens, applyBlockReason, revertBlockReason, MAX_CHAT_INPUT_TOKENS } from './pipeline-pane-state.js';
import { paneLoss, withoutComments } from './pipeline-pane-losses.js';

// COMP-PIPE-EDIT-6: browser-safe basename (no node:path) for matching a watcher's
// prefixed path (<prefix>/<file>) against the bare editorSpecFile.
function basename(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

// COMP-PIPE-EDIT-1: v0.1 specs are not validated by Stratum (IR_UNKNOWN_VERSION);
// they load read-only with a banner. v0.2/v0.3 are fully editable.
//
// COMP-PIPELINE-QUARANTINE follow-up: a spec that is not v1 CANNOT RUN, and the
// picker now says so (`tsCompatible` from the server). Editability is deliberately
// NOT gated on that: making a stranded spec read-only would block the one edit
// that matters — migrating it — from the surface built for editing specs.
function isReadOnlyVersion(version) {
  return String(version) === '0.1';
}

// Pick a unique step id for a newly added step within a flow.
function uniqueStepId(steps, base = 'new_step') {
  const taken = new Set((steps || []).map(s => s.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n += 1;
  return `${base}_${n}`;
}

// The editor mutates the model in place (single source of truth), but Zustand
// subscribers compare by reference — so after every mutation we must hand back
// fresh refs at the levels the canvas/inspector read (model → flows → flow →
// steps → step) or valid edits won't re-render. _doc/contracts are shared.
function reactiveModel(m) {
  if (!m) return m;
  return { ...m, flows: m.flows.map(f => ({ ...f, steps: f.steps.map(s => ({ ...s })) })) };
}

// An unsaved edit of the open spec, put beside the others before another spec replaces it. All of it goes along: the model, text
// of the YAML pane that cannot be read yet, and the version it was read at, so a file changed meanwhile still raises the conflict.
const ASIDE_FIELDS = [
  'editorWorkspace', 'editorSpecFile', 'editorModel', 'editorVersion', 'editorSelectedFlow', 'editorSelectedStep', 'editorDirty',
  'editorErrors', 'editorReadOnly', 'editorSpecHash', 'editorSpecText', 'editorSaveScope', 'editorConflict', 'editorSaveRefusal',
  'editorYamlBuffer', 'editorYamlError', 'chatUndo',
];
const asideKey = (workspace, file) => JSON.stringify([workspace ?? null, file]);
// A save can finish after another file opens. Keep the text and its revision together in either place.
function savedBase(data, previous, sent, overwrittenFlow) {
  const base = {
    editorSpecHash: typeof data.hash === 'string' ? data.hash : previous.editorSpecHash,
    editorSpecText: typeof data.text === 'string' ? data.text : null,
    editorConflict: null,
  };
  if (!overwrittenFlow || base.editorSpecText == null) return base;

  // A single-flow overwrite preserved other people's flows on disk. Do not
  // attach the new hash to the old siblings, even for a file set aside.
  const current = previous.editorModel;
  const siblings = model => JSON.stringify({
    ...model, flows: model.flows.filter(flow => flow.name !== overwrittenFlow),
  });
  if (previous.editorYamlBuffer != null || siblings(current) !== siblings(sent)) {
    // The person started editing another part of the document during the
    // save. Keep their draft on its original base so it cannot overwrite the
    // merged version on the next ordinary save.
    return { editorConflict: { currentHash: data.hash ?? null }, editorDirty: true };
  }
  try {
    const merged = specToModel(YAML.parse(base.editorSpecText));
    const local = current.flows.find(flow => flow.name === overwrittenFlow);
    const index = merged.flows.findIndex(flow => flow.name === overwrittenFlow);
    if (!local || index < 0) throw Error('The saved flow cannot be located.');
    merged.flows[index] = local; // includes edits made after the request
    const selected = merged.flows.some(flow => flow.name === previous.editorSelectedFlow)
      ? previous.editorSelectedFlow : overwrittenFlow;
    return {
      ...base, editorModel: reactiveModel(merged), editorSelectedFlow: selected,
      editorVersion: merged.version, editorReadOnly: isReadOnlyVersion(merged.version),
      editorErrors: validateFlow(merged, selected),
    };
  } catch (error) {
    console.warn('[vision] could not reconcile the saved workflow:', error.message);
    return { editorConflict: { currentHash: data.hash ?? null }, editorDirty: true };
  }
}

function asideWithOpenEdit(get) {
  if (get().editorYamlBuffer != null) get().flushYaml(); // the YAML pane does the same when it closes
  const open = get();
  if (!open.editorSpecFile || !(open.editorDirty || open.editorYamlBuffer != null)) return { ...open.editorAside };
  const edit = Object.fromEntries(ASIDE_FIELDS.map((field) => [field, open[field]]));
  return { ...open.editorAside, [asideKey(open.editorWorkspace, open.editorSpecFile)]: edit };
}

let specRequest = 0; // the newest question for a spec; an answer to an older one is dropped
/** Whether the page went to another project since `asked`. Null is not another project: the page had not learned yet which one it shows. */
const leftProject = (asked) => asked != null && getWorkspaceId() !== asked;
/** Chats are kept by file name, so those of one project are dropped when a spec of another one opens. The server has them. */
const otherChat = (get, workspace) => ((get().editorWorkspace ?? null) === (workspace ?? null) ? {} : { chatByFile: {} });
const isClean = (s) => !s.editorDirty && s.editorYamlBuffer == null && !s.editorYamlError;
const holdsUnsavedEdit = (s) => (s.editorSpecFile && !isClean(s)) || Object.keys(s.editorAside).length > 0;
/** After a project switch the spec of the project left must not stay open: Save would write it into this one. Its edit is kept. */
function closeOtherProjectsSpec(get, set, workspace) {
  if (!get().editorSpecFile || !leftProject(get().editorWorkspace)) return;
  specRequest++;
  set({
    editorAside: asideWithOpenEdit(get), ...otherChat(get, workspace), editorWorkspace: workspace,
    editorSpecFile: null, editorModel: null, editorVersion: null, editorSelectedFlow: null, editorSelectedStep: null, editorDirty: false,
    editorErrors: { errors: [], warningsByStepId: {} }, editorReadOnly: false, editorSpecHash: null, editorSpecText: null, editorSaveScope: 'flow',
    editorConflict: null, editorSaveRefusal: null, editorYamlBuffer: null, editorYamlError: null, chatUndo: null,
  });
}

const originId = (step) => step._renamedFrom ?? step.id;
/**
 * `sent` is what the file holds now: a renamed step of `model` points at the id it was saved under. `model` may be newer than what
 * was sent. `flowName`: only this flow was saved.
 */
function anchorRenames(model, sent, flowName) {
  for (const flow of model.flows) {
    if (flowName && flow.name !== flowName) continue;
    const saved = new Map((sent.flows.find((f) => f.name === flow.name)?.steps ?? []).map((s) => [originId(s), s.id]));
    for (const step of flow.steps) {
      if (step._renamedFrom === undefined) continue;
      const id = saved.get(step._renamedFrom) ?? step._renamedFrom;
      if (id === step.id) delete step._renamedFrom;
      else step._renamedFrom = id;
    }
  }
}

// COMP-PIPE-EDIT-6: a YAML-pane edit is spec-wide, so it can break ANY flow, not
// just the selected one. Validate every editable flow and aggregate into the
// single editorErrors shape (flat errors[] + per-step warnings keyed by step id).
//
// errors[] aggregates across ALL editable flows (it drives the global error count
// + banner). warningsByStepId, however, is populated ONLY from the currently
// selected flow: step ids are flow-local but not globally unique (e.g. `review`
// can exist in two flows), and the canvas/inspector key per-node badges by bare
// step id while rendering only the selected flow. Merging warnings across flows
// would bleed a non-selected flow's error onto a same-id node in the visible flow.
function validateSpecWide(model, flows, selectedFlow) {
  const errors = [];
  let warningsByStepId = {};
  for (const name of (flows || [])) {
    const r = validateFlow(model, name);
    for (const e of (r.errors || [])) errors.push(e);
    if (name === selectedFlow) warningsByStepId = { ...(r.warningsByStepId || {}) };
  }
  return { errors, warningsByStepId };
}

/**
 * useVisionStore — Zustand singleton store.
 *
 * Single WebSocket connection, single state atom, single set of intervals.
 * All components read from the same store via useVisionStore() selectors.
 *
 * COMP-STATE-1: Replaces the old React hook that created independent state
 * per component (12 WebSockets, 12 intervals, 12 state copies).
 */

// ─── DOM snapshot (for server snapshot requests) ─────────────────────────────

function collectDOMSnapshot() {
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT']);
  const MAX_DEPTH = 12;
  const MAX_TEXT = 120;

  function walk(el, depth) {
    if (!el || depth > MAX_DEPTH) return null;
    if (el.nodeType === Node.TEXT_NODE) {
      const text = el.textContent.trim();
      return text ? text.slice(0, MAX_TEXT) : null;
    }
    if (el.nodeType !== Node.ELEMENT_NODE) return null;
    if (SKIP_TAGS.has(el.tagName)) return null;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return null;

    const node = {};
    const role = el.getAttribute('role') || el.getAttribute('aria-label');
    const tag = el.tagName.toLowerCase();
    if (role) node.role = role;
    else node.tag = tag;
    if (el.className && typeof el.className === 'string') {
      const cls = el.className.trim();
      if (cls.length < 80) node.class = cls;
    }
    const children = [];
    for (const child of el.childNodes) {
      const c = walk(child, depth + 1);
      if (c) children.push(c);
    }
    if (children.length === 1 && typeof children[0] === 'string') {
      node.text = children[0];
    } else if (children.length > 0) {
      node.children = children;
    }
    if (!role && (tag === 'div' || tag === 'span') && !node.text && children.length === 1 && typeof children[0] === 'object') {
      return children[0];
    }
    return node;
  }

  const root = document.querySelector('[data-snapshot-root]') || document.body;
  return walk(root, 0);
}

// ─── Refs (mutable, shared across all subscribers) ───────────────────────────

const refs = {
  ws: null, // reconnect handle returned by createReconnectingWS (has .close())
  snapshotProvider: null,
  prevItemMap: null,
  changeTimer: null,
  sessionEndTimer: null,
  gates: [],
  pendingResolveIds: new Set(),
  resolvingIds: new Set(), // fix r1 (M2): gates with a resolve request in flight
  buildPollInterval: null,
  recentErrorsInterval: null,
  connected: false,
};

const EMPTY_CHANGES = { newIds: new Set(), changedIds: new Set() };

/** Fix r3 (delta 2 H1): shown when the open project is no longer the one a decision was opened for. */
export const GATE_PROJECT_CHANGED = 'Project changed: this gate belongs to another project than the one open now, so nothing was sent. Switch back to it to decide.';

/**
 * Why a decision about the scoped gate `ref` may not be sent now, or null. `records` is the workspace whose records the
 * store holds (the server's stamp), `open` the HTTP workspace. A ref with no workspace is refused: nothing defaults it.
 */
export function gateDecisionRefusal(ref, records, open) {
  if (!records) return "This project's gates are still loading. Decide once they are shown.";
  if (!ref) return 'This decision names no project, so nothing was sent.';
  if (ref.workspaceId !== records || (open && open !== records)) return GATE_PROJECT_CHANGED;
  return null;
}

// ─── Zustand store ───────────────────────────────────────────────────────────

export const useVisionStore = create((set, get) => {
  let buildHistoryRequest = 0;

  // ── REST helpers ─────────────────────────────────────────────────────────

  // COMP-APICALL-ERRORS-1: every failure (HTTP error, network error, unreadable body) is shown
  // through the app's existing toast (`notify`) and returned as `{error}`; it never throws.
  // `silent` is for callers that render the error on their own surface (inline form error).
  async function apiCall(url, options, { silent = false } = {}) {
    const fail = (message, more) => {
      const { detail, ...rest } = more ?? {};
      console.error(`[vision] API error ${url}:`, detail ?? message);
      // With a raw text beside it the message is a whole sentence for the person.
      if (!silent) notify(detail || rest.item ? message : `Request failed: ${message}`, 'error');
      // `notified` tells runVisionMutation the user already saw this failure (one toast per failure).
      return { error: message, notified: !silent, ...rest };
    };
    let res;
    try {
      res = await wsFetch(url, options);
    } catch (err) {
      if (err?.name === 'ProjectLeft' && err.accepted) return { error: err.message, notified: true }; // no failure, and nothing for this project
      return fail(err?.message || 'Network error');
    }
    let data;
    try {
      data = await res.json();
    } catch {
      return res.ok ? fail('Unreadable server response') : fail(`HTTP ${res.status}`);
    }
    // A refusal that carries the newer state (settings or an item changed meanwhile) hands it on.
    const newer = data?.settings ? { settings: data.settings } : refusedForChange(data) ? { item: data.item } : null;
    if (!res.ok) return fail(data?.error || `HTTP ${res.status}`, { ...(data?.detail && { detail: data.detail }), ...(newer && { code: data.code, ...newer }) });
    return data;
  }

  const settingsWrites = createSettingsWrites({
    send: (path, method, body) => apiCall(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, { silent: true }),
    getSettings: () => get().settings,
    setSettings: (settings) => set({ settings }),
    getWorkspace: getWorkspaceId,
    notify: (message) => notify(/^This was not saved/.test(message) ? message : `Request failed: ${message}`, 'error'),
  });

  // Fix r2 (M1, M2): one gate record updated in place, only while the store still holds the reference's workspace.
  function markGate(ref, patch) {
    set((st) => {
      if (st.snapshotWorkspace !== ref.workspaceId) return st;
      const gates = st.gates.map((g) => (g?.id === ref.gateId ? { ...g, ...patch } : g));
      refs.gates = gates;
      return { gates };
    });
  }
  async function reconcileGate(ref) {
    if (getWorkspaceId() !== ref.workspaceId) return null;
    const fresh = await apiCall(`/api/vision/gates/${encodeURIComponent(ref.gateId)}`, { cache: 'no-store' }, { silent: true });
    const checked = gateReadback(ref, fresh, getWorkspaceId(), get().snapshotWorkspace);
    if (checked) markGate(ref, fresh);
    return checked;
  }

  // ── WebSocket connection ─────────────────────────────────────────────────

  // Fix r1 (H2): a build-state reply is this project's only if the workspace has not moved since it was asked for.
  function setActiveBuildFor(ws, data) {
    if (getWorkspaceId() !== ws) return;
    set(s => refreshBuilds(s, ws, data?.state ?? null, data?.others));
  }

  function readBuilds() {
    const ws = getWorkspaceId();
    wsFetch('/api/build/state')
      .then(r => r.json())
      .then(data => setActiveBuildFor(ws, data))
      .catch(() => {});
  }

  function handleOpen() {
    set({ connected: true, snapshotWorkspace: null }); // fix r2 (H1): records are unplaced until this connection's snapshot names them
    readBesideSnapshot();
  }

  /** Messages were missed: the server sends its present state, and what is not in it is read again. */
  function catchUp(handle) {
    handle.send(JSON.stringify({ type: 'catchUp' }));
    readBesideSnapshot();
  }

  function readBesideSnapshot() {
    // Hydrate build state on connect
    const ws = getWorkspaceId();
    readBuilds();
    get().refreshPipelineDraft();
    // COMP-VIS-1: Hydrate spawned agents on connect (only if no live events yet)
    wsFetch('/api/agents/tree')
      .then(r => r.json())
      .then(data => {
        if (leftProject(ws)) { console.warn('[vision] agent list of the previous project dropped'); return; }
        const current = get().spawnedAgents;
        if (current.length === 0) {
          set({ spawnedAgents: (data.agents || []).map(a => ({
            agentId: a.agentId, attemptId: a.attemptId, parentSessionId: a.parentSessionId,
            agentType: a.agentType, status: a.status || 'unknown',
            startedAt: a.startedAt, completedAt: a.completedAt ?? null, prompt: a.prompt,
          }))});
          return;
        }
        // A08-F2: after a restart nobody reports the end of an agent the old server ran, so an open page asks the list.
        const seen = new Map((data.agents || []).map(a => [a.agentId, a]));
        const over = (a) => { const now = seen.get(a.agentId); return a.status === 'running' && now?.attemptId === a.attemptId && now.status && now.status !== 'running'; };
        if (current.some(over)) set({ spawnedAgents: current.map(a => (over(a) ? { ...a, status: seen.get(a.agentId).status, completedAt: seen.get(a.agentId).completedAt ?? null, silent: false } : a)) });
      })
      .catch(() => {});
  }

  function handleMessage(event, read) {
    try {
      const msg = read ?? JSON.parse(event.data);
      // COMP-PIPE-EDIT-6: the pipelines watcher emits a dedicated specChanged on
      // the vision WS. The watcher path is prefixed (<prefix>/<file>) while
      // editorSpecFile is a bare filename — compare on the basename. Routed to the
      // editor slice (which owns loadSpecForEdit + the conflict state).
      if (msg.type === 'specChanged') {
        const open = get().editorSpecFile;
        if (open) {
          const changed = basename(msg.file || msg.path || '');
          if (changed && changed === basename(open)) {
            get().handleSpecChanged({ currentHash: msg.hash ?? msg.currentHash });
          }
        }
        return;
      }
      handleVisionMessage(msg, {
          prevItemMapRef: { get current() { return refs.prevItemMap; }, set current(v) { refs.prevItemMap = v; } },
          snapshotProviderRef: { get current() { return refs.snapshotProvider; }, set current(v) { refs.snapshotProvider = v; } },
          gatesRef: { get current() { return refs.gates; }, set current(v) { refs.gates = v; } },
          pendingResolveIdsRef: { get current() { return refs.pendingResolveIds; }, set current(v) { refs.pendingResolveIds = v; } },
          changeTimerRef: { get current() { return refs.changeTimer; }, set current(v) { refs.changeTimer = v; } },
          sessionEndTimerRef: { get current() { return refs.sessionEndTimer; }, set current(v) { refs.sessionEndTimer = v; } },
          wsRef: { get current() { return refs.ws?.socket || null; }, set current(_v) { /* managed by reconnect helper */ } },
          collectDOMSnapshot,
        }, {
          setItems: (updater) => set(s => ({ items: typeof updater === 'function' ? updater(s.items) : updater })),
          setConnections: (updater) => set(s => ({ connections: typeof updater === 'function' ? updater(s.connections) : updater })),
          setGates: (updater, workspaceId) => {
            set(s => {
              const next = typeof updater === 'function' ? updater(s.gates) : updater;
              refs.gates = next; // keep ref in sync
              // An incremental event keeps the stamp of its full snapshot.
              if (workspaceId === undefined) return { gates: next };
              const snapshotWorkspace = typeof workspaceId === 'string' && workspaceId !== '' ? workspaceId : null;
              return { gates: next, snapshotWorkspace };
            });
          },
          setGateEvent: (v) => set({ gateEvent: v }),
          setRecentChanges: (updater) => set(s => ({ recentChanges: typeof updater === 'function' ? updater(s.recentChanges) : updater })),
          setAgentActivity: (updater) => set(s => ({ agentActivity: typeof updater === 'function' ? updater(s.agentActivity) : updater })),
          setAgentErrors: (updater) => {
            set(s => {
              const next = typeof updater === 'function' ? updater(s.agentErrors) : updater;
              // P1 fix: immediately recompute recentErrors on every agentErrors change
              const cutoff = Date.now() - 60_000;
              const recent = next.filter(e => new Date(e.timestamp).getTime() > cutoff).slice(-5);
              return { agentErrors: next, recentErrors: recent };
            });
          },
          setSessionState: (updater) => set(s => ({ sessionState: typeof updater === 'function' ? updater(s.sessionState) : updater })),
          setSpawnedAgents: (updater) => set(s => ({ spawnedAgents: typeof updater === 'function' ? updater(s.spawnedAgents) : updater })),
          setAgentRelays: (updater) => set(s => ({ agentRelays: typeof updater === 'function' ? updater(s.agentRelays) : updater })),
          setSettings: (v) => set({ settings: v }),
          setPipelineDraft: (v) => set({ pipelineDraft: v }),
          setActiveBuild: updater => set(s => receiveBuild(s, getWorkspaceId(), updater)),
          setOtherBuilds: builds => set(s => {
            const workspace = getWorkspaceId();
            return refreshBuilds(s, workspace, s.activeBuildWorkspace === workspace ? s.activeBuild : null, builds);
          }),
          updateOtherBuilds: update => set(s => ({ otherBuilds: s.otherBuilds.map(update) })),
          setSessions: (updater) => set(s => ({ sessions: typeof updater === 'function' ? updater(s.sessions) : updater })),
          setFeatureTimeline: (updater) => set(s => ({ featureTimeline: typeof updater === 'function' ? updater(s.featureTimeline) : updater })),
          setIterationStates: (updater) => set(s => ({ iterationStates: typeof updater === 'function' ? updater(s.iterationStates) : updater })),
          // COMP-OBS-TIMELINE: decision event store setters
          appendDecisionEvent: (ev) => set(s => {
            if (!ev?.id) return s;
            if (s.decisionEvents.some(e => e.id === ev.id)) return s;
            return { decisionEvents: [...s.decisionEvents, ev] };
          }),
          setDecisionEventsSnapshot: (arr) => set({ decisionEvents: Array.isArray(arr) ? arr : [] }),
          // COMP-OBS-STATUS: status snapshot setter for WS handler
          setStatusSnapshot: (fc, snap) => set(s => ({
            statusSnapshots: { ...s.statusSnapshots, [fc]: snap },
          })),
          // COMP-OBS-STATUS: drop cached snapshots on hydrate so the selection-change
          // effect refetches against current server state after reconnect.
          clearStatusSnapshots: () => set({ statusSnapshots: {} }),
          EMPTY_CHANGES,
        });
    } catch {
      // ignore parse errors
    }
  }

  function connect() {
    if (refs.disposed) return;
    if (refs.ws) return; // already constructed; reconnect helper manages lifecycle
    refs.ws = createReconnectingWS({
      url: () => visionWsUrl(),
      onOpen: handleOpen,
      onMessage: handleMessage,
      onGap: catchUp,
      onClose: () => set({ connected: false, snapshotWorkspace: null }),
    });
  }

  // ── Start connection + intervals on store creation ───────────────────────

  // Hydrate session
  const startedIn = getWorkspaceId();
  wsFetch('/api/session/current')
    .then(r => r.json())
    .then(data => {
      if (leftProject(startedIn)) { console.warn('[vision] session of the previous project dropped'); return; }
      if (data.session) {
        set(s => s.sessionState ? {} : {
          sessionState: {
            id: data.session.id, active: true, startedAt: data.session.startedAt,
            source: data.session.source || 'hydrated', toolCount: data.session.toolCount || 0,
            errorCount: data.session.errorCount || 0, summaries: data.session.summaries || [],
            featureCode: data.session.featureCode || null,
            featureItemId: data.session.featureItemId || null,
            phaseAtBind: data.session.phaseAtBind || null,
            boundAt: data.session.boundAt || null,
          },
        });
      }
    })
    .catch(() => console.warn('[vision] Failed to hydrate session state'));

  // Build state polling (5s fallback)
  refs.buildPollInterval = setInterval(readBuilds, 5_000);

  // Recent errors interval (10s, ages out old errors)
  refs.recentErrorsInterval = setInterval(() => {
    const { agentErrors } = get();
    const cutoff = Date.now() - 60_000;
    const recent = agentErrors
      .filter(e => new Date(e.timestamp).getTime() > cutoff)
      .slice(-5);
    set({ recentErrors: recent });
  }, 10_000);

  // Connect WebSocket
  connect();

  // ── Return initial state + actions ───────────────────────────────────────

  return {
    // State
    items: [],
    connections: [],
    connected: false,
    // COMP-UI-GATES-IN-DRAWER-1 fix r2 (H1): the workspace the server named in this connection's last full snapshot
    // (`visionState`/`hydrate` carry `workspaceId`): whose `gates` and `items` these are. Null until named; every gate
    // decision is refused while it is null or is not the open workspace.
    snapshotWorkspace: null,
    recentChanges: EMPTY_CHANGES,
    agentActivity: [],
    agentErrors: [],
    recentErrors: [],
    spawnedAgents: [],
    agentRelays: [],
    sessionState: null,
    gates: [],
    gateEvent: null,
    settings: null,
    pipelineDraft: null,
    activeBuild: null,
    otherBuilds: [], // the ones at work beside it
    previousBuilds: [],
    iterationStates: new Map(),
    sessions: [],
    // COMP-COCKPIT-3: past-builds history (fetched on demand when the view opens)
    buildHistory: [],
    buildHistoryWorkspace: null,
    activeBuildWorkspace: null,
    buildHistoryLoading: true,
    buildHistoryError: null,
    buildHistoryDamaged: 0,
    featureTimeline: [],
    selectedPhase: (() => {
      try { return localStorage.getItem('compose:selectedPhase') || null; } catch { return null; }
    })(),
    // COMP-OBS-BRANCH: per-feature [branchIdA, branchIdB] selection for the compare panel.
    // Session-local; never persisted.
    selectedBranches: {},

    // COMP-OBS-TIMELINE: decision events store slice (in-memory only, re-seeded on reconnect).
    decisionEvents: [],

    // COMP-OBS-STATUS: per-feature status snapshot map { [featureCode]: StatusSnapshot }
    // In-memory, populated by WS push + single GET on feature selection.
    statusSnapshots: {},

    // ── COMP-PIPE-EDIT-1/-2: visual pipeline editor slice ──────────────────
    // All in-memory; the model is the single source of truth, the canvas and
    // inspector are pure projections of it. saveSpec() persists to disk.
    editorSpecFile: null,      // selected pipelines/*.stratum.yaml filename
    editorSpecs: [],           // [{ file, version, flows[] }] from GET /api/pipeline/specs
    editorModel: null,         // specToModel() output ({ version, flows[], contracts{}, _doc })
    editorVersion: null,       // spec version string ('0.2' | '0.3' | '0.1' | …)
    editorSelectedFlow: null,  // name of the flow currently being edited
    editorSelectedStep: null,  // id of the selected step within the flow
    editorDirty: false,        // unsaved edits since last load/save
    editorErrors: { errors: [], warningsByStepId: {} },
    editorReadOnly: false,     // true for v0.1 specs (Stratum can't validate them)

    // ── COMP-PIPE-EDIT-6: YAML sync + conflict resolution ──────────────────
    editorSpecHash: null,      // sha-256 of the on-disk text at load (conflict base)
    editorSpecText: null,      // exact text of that revision, including comments absent from the diagram
    editorSaveScope: 'flow',   // 'flow' | 'spec' — latched to 'spec' by any spec-wide
                               // mutation (YAML-pane edit or collapse); reset on load/save/reload
    editorConflict: null,      // null | { currentHash } — set on 409 or specChanged-while-dirty
    editorSaveRefusal: null,   // null | string: why the engine refused the last save, with the place (N5)
    editorYamlBuffer: null,    // null when the pane isn't holding pending text; else raw buffer
    editorYamlError: null,     // last YAML parse error message (pane), or null
    editorWorkspace: null,     // the project the open spec was read from
    editorAside: {},           // unsaved edits of specs another one replaced, by asideKey()

    // ── COMP-PIPE-EDIT-CHAT-PANE-1: spec chat ───────────────────────────────
    // Keyed by spec file so a pane switch never loses a draft or an in-flight turn.
    chatByFile: {},            // { [file]: { messages: [{role,text,proposal?,applied?,streaming?}], busy, error } }
    chatUndo: null,            // one level: { file, index, yaml, appliedYaml, dirty, scope } captured by Apply

    // Actions

    setSelectedBranches: (featureCode, pair) => set(s => ({
      selectedBranches: { ...s.selectedBranches, [featureCode]: pair },
    })),

    // COMP-OBS-STATUS: store snapshot for a featureCode (map-style merge)
    setStatusSnapshot: (featureCode, snap) => set(s => ({
      statusSnapshots: { ...s.statusSnapshots, [featureCode]: snap },
    })),

    // COMP-OBS-STATUS: clear all snapshots — called on WS reconnect so the
    // selection-change effect refetches against current server state.
    clearStatusSnapshots: () => set({ statusSnapshots: {} }),

    // COMP-OBS-TIMELINE: replace full decisionEvents slice from snapshot (on reconnect/hydrate)
    setDecisionEventsSnapshot: (arr) => set({ decisionEvents: Array.isArray(arr) ? arr : [] }),

    // COMP-OBS-TIMELINE: append single event, deduplicating by id (set-style merge)
    appendDecisionEvent: (ev) => set(s => {
      if (!ev?.id) return s;
      if (s.decisionEvents.some(e => e.id === ev.id)) return s;
      return { decisionEvents: [...s.decisionEvents, ev] };
    }),

    registerSnapshotProvider: (provider) => { refs.snapshotProvider = provider; },

    refreshBuilds: readBuilds,
    setActiveBuild: (v) => set({ activeBuild: v, activeBuildWorkspace: getWorkspaceId() }),

    // COMP-COCKPIT-3: fetch past-builds history (read-only GET /api/builds).
    setBuildHistory: (v) => {
      buildHistoryRequest++;
      set({ buildHistory: Array.isArray(v) ? v : [], buildHistoryDamaged: 0, buildHistoryLoading: false, buildHistoryError: null });
    },
    // Fix r1 (H2): the list is tagged with the workspace it was read for, and a reply that lands after a project switch is
    // dropped with one WARNING (it is the previous project's history), so it never cuts the new project's gates.
    fetchBuildHistory: async () => {
      const request = ++buildHistoryRequest;
      const ws = getWorkspaceId();
      set({ buildHistoryLoading: true, buildHistoryError: null });
      try {
        const res = await wsFetch('/api/builds');
        const data = await res.json().catch(() => null);
        if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
        if (!Array.isArray(data?.builds)) throw new Error('Invalid build history response');
        if (getWorkspaceId() !== ws) { console.warn('[vision] build history reply from the previous project dropped'); return; }
        if (request === buildHistoryRequest) {
          set({ buildHistory: data.builds, buildHistoryDamaged: data.damaged ?? 0, buildHistoryLoading: false, buildHistoryWorkspace: ws });
        }
      } catch (error) {
        if (getWorkspaceId() !== ws) { console.warn('[vision] build history reply from the previous project dropped'); return; }
        if (request === buildHistoryRequest) {
          set({ buildHistory: [], buildHistoryDamaged: 0, buildHistoryLoading: false, buildHistoryError: error.message, buildHistoryWorkspace: ws });
        }
      }
    },

    refreshPipelineDraft: async () => {
      const workspace = getWorkspaceId();
      const previous = get().pipelineDraft;
      try {
        const res = await wsFetch('/api/pipeline/draft');
        if (!res.ok) throw new Error(String(res.status));
        const { draft, unreadable } = await res.json();
        if (workspace === getWorkspaceId() && get().pipelineDraft === previous)
          set({ pipelineDraft: draft ?? null, pipelineDraftUnreadable: unreadable ?? null });
      } catch {
        // Keep any pending review visible until the next confirmed read.
      }
    },
    setPipelineDraft: (v) => set({ pipelineDraft: v }),

    // ── COMP-PIPE-EDIT-1/-2: pipeline editor actions ───────────────────────

    // Re-run structural validation and store the result. Internal helper,
    // callable after any mutation; safe when nothing is loaded.
    //
    // COMP-PIPE-EDIT-6 (Codex fix): scope-aware. When editorSaveScope is 'spec'
    // (latched by a YAML-pane flush or a collapse), a single mutation can leave
    // an error standing in a NON-selected/newly-created flow. Re-validating with
    // single-flow validateFlow would silently drop those errors and re-enable
    // Save/Save-as-template. So under scope 'spec' we aggregate spec-wide over
    // EVERY editable flow (warnings still keyed to the selected flow). Under
    // scope 'flow' we keep the cheaper single-flow validation.
    _revalidateEditor: () => {
      const { editorModel, editorSelectedFlow, editorSaveScope } = get();
      if (!editorModel || !editorSelectedFlow) {
        set({ editorErrors: { errors: [], warningsByStepId: {} } });
        return;
      }
      if (editorSaveScope === 'spec') {
        const flows = listEditableFlows(editorModel._doc);
        set({ editorErrors: validateSpecWide(editorModel, flows, editorSelectedFlow) });
        return;
      }
      set({ editorErrors: validateFlow(editorModel, editorSelectedFlow) });
    },

    // List the raw spec files on disk (filename-keyed; metadata-comment specs are
    // sometimes omitted, so editor discovery is by filename).
    loadSpecList: async () => {
      const workspace = getWorkspaceId();
      closeOtherProjectsSpec(get, set, workspace);
      const data = await apiCall('/api/pipeline/specs');
      if (leftProject(workspace)) { console.warn('[vision] workflow list of the previous project dropped'); return get().editorSpecs; }
      const specs = Array.isArray(data?.specs) ? data.specs : [];
      set({ editorSpecs: specs });
      return specs;
    },

    // The picker's way in: a spec with a kept unsaved edit comes back with that edit, else it is read from disk.
    // Choosing another spec never drops the edit of the open one (COMP-V2-ACCEPTANCE-FIXES-1).
    openSpec: async (file) => {
      const key = asideKey(getWorkspaceId(), file);
      const kept = get().editorAside[key];
      if (!kept) return get().loadSpecForEdit(file);
      const editorAside = asideWithOpenEdit(get);
      delete editorAside[key];
      specRequest++; // a file still being read was asked for before this
      set({ ...kept, editorAside, ...otherChat(get, kept.editorWorkspace) });
      return kept.editorModel;
    },
    dropAside: (key) => set((s) => {
      const editorAside = { ...s.editorAside };
      delete editorAside[key];
      return { editorAside };
    }),

    // Load a spec's raw YAML, parse it, build the editable model, and select the
    // first editable flow. v0.1 specs load read-only with editorReadOnly=true.
    // `newHash`: read because the file changed on disk, so it gives way to what was typed while it was read.
    loadSpecForEdit: async (file, { newHash } = {}) => {
      const request = ++specRequest;
      const workspace = getWorkspaceId();
      const data = await apiCall(`/api/pipeline/spec?file=${encodeURIComponent(file)}`, undefined, { silent: true });
      if (request !== specRequest || leftProject(workspace)) { console.warn('[vision] an older workflow answer dropped'); return null; }
      if (newHash !== undefined && !isClean(get())) {
        const hash = newHash ?? data?.hash;
        if (!get().editorConflict && (!hash || hash !== get().editorSpecHash)) set({ editorConflict: { currentHash: hash ?? null } });
        return null;
      }
      if (data?.error || typeof data?.text !== 'string') {
        set({ editorErrors: { errors: [data?.error || 'Failed to load spec'], warningsByStepId: {} } });
        return null;
      }
      let parsed = null;
      let broken = null;
      try { parsed = YAML.parse(data.text); } catch (error) { broken = error; }
      const flows = broken ? [] : listEditableFlows(parsed);
      // The open file was emptied or damaged meanwhile. The page holds the only whole text, so it keeps it and asks.
      if (newHash !== undefined && flows.length === 0 && get().editorModel?.flows?.length > 0) {
        set({ editorConflict: { currentHash: data.hash ?? newHash } });
        return null;
      }
      if (broken) {
        set({ editorErrors: { errors: [`This file is not a workflow Compose can read: ${broken.message}`], warningsByStepId: {} } });
        return null;
      }
      const model = specToModel(parsed);
      const selectedFlow = flows[0] || null;
      const readOnly = isReadOnlyVersion(model.version);
      // Another spec replaces the open one: its unsaved edit is kept. The same spec again is a reload, which means the disk text.
      const replaces = get().editorSpecFile !== file || get().editorWorkspace !== workspace;
      set({
        ...otherChat(get, workspace),
        editorAside: replaces ? asideWithOpenEdit(get) : get().editorAside,
        editorWorkspace: workspace,
        editorSpecFile: file,
        editorModel: model,
        editorVersion: model.version ?? null,
        editorSelectedFlow: selectedFlow,
        editorSelectedStep: null,
        editorDirty: false,
        editorReadOnly: readOnly,
        editorErrors: selectedFlow
          ? validateFlow(model, selectedFlow)
          : { errors: [], warningsByStepId: {} },
        // COMP-PIPE-EDIT-6: a fresh load is the conflict base; reset the latched
        // save scope and any buffered/erroring pane text and clear any conflict.
        editorSpecHash: typeof data.hash === 'string' ? data.hash : null,
        editorSpecText: data.text,
        editorSaveScope: 'flow',
        editorConflict: null,
        editorSaveRefusal: null,
        editorYamlBuffer: null,
        editorYamlError: null,
        chatUndo: null,
      });
      return model;
    },

    // COMP-PIPE-EDIT-6 (Codex fix): set the selection first, then revalidate via
    // the scope-aware helper. Under scope 'spec' this keeps non-selected flows'
    // errors instead of clobbering editorErrors with single-flow validateFlow
    // for only the newly-selected flow (which would re-enable Save/Save-as-template).
    // A save of one flow would leave out the edit of the flow that is left here, so from now on the whole spec is saved.
    selectFlow: (name) => {
      const leavesEdit = get().editorDirty && name !== get().editorSelectedFlow;
      set({ editorSelectedFlow: name, editorSelectedStep: null, ...(leavesEdit && { editorSaveScope: 'spec' }) });
      get()._revalidateEditor();
    },

    selectStep: (id) => set({ editorSelectedStep: id }),

    // Patch fields on the selected flow's step. Mutates the model in place
    // (the model is the single source of truth), marks dirty, revalidates.
    updateStep: (id, patch) => {
      const { editorModel, editorSelectedFlow, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return;
      const steps = flowSteps(editorModel, editorSelectedFlow);
      const step = steps.find(s => s.id === id);
      if (!step) return;
      Object.assign(step, patch);
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
    },

    // Rename a step id via the lib so all reference fields are rewritten and the
    // _renamedFrom hint is set (the save path needs it to match the disk node).
    renameStep: (oldId, newId) => {
      const { editorModel, editorSelectedFlow, editorSelectedStep, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return;
      if (!newId || oldId === newId) return;
      renameStepInModel(editorModel, editorSelectedFlow, oldId, newId);
      set({
        editorModel: reactiveModel(editorModel),
        editorDirty: true,
        editorSelectedStep: editorSelectedStep === oldId ? newId : editorSelectedStep,
      });
      get()._revalidateEditor();
    },

    // Append a fresh agent step with a unique id to the selected flow.
    addStep: () => {
      const { editorModel, editorSelectedFlow, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return null;
      const flow = editorModel.flows.find(f => f.name === editorSelectedFlow);
      if (!flow) return null;
      const id = uniqueStepId(flow.steps);
      // D3: a new step's instruction is written to its physical field on save —
      // `do` for a TS v1 pipeline, `intent` for v0.3 — so tag its intent key by the
      // spec version, never defaulting to the python-era `intent` on a v1 spec.
      const _intentKey = editorModel.version === 1 ? 'do' : 'intent';
      const newStep = {
        id, kind: 'agent', agent: '', function: undefined, intent: '', _intentKey,
        inputs: {}, output_contract: undefined, ensure: [], retries: undefined,
        depends_on: [], on_fail: undefined, _extra: {},
      };
      flow.steps.push(newStep);
      set({ editorModel: reactiveModel(editorModel), editorDirty: true, editorSelectedStep: id });
      get()._revalidateEditor();
      return id;
    },

    // Delete a step. Blocked (surfaced in editorErrors, no mutation) when another
    // step still references it via any ref field (depends_on/on_fail/gate/source).
    deleteStep: (id) => {
      const { editorModel, editorSelectedFlow, editorSelectedStep, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return false;
      const check = canDeleteStep(editorModel, editorSelectedFlow, id);
      if (!check.ok) {
        get()._surfaceEditorError(check.reason, id);
        return false;
      }
      deleteStepInModel(editorModel, editorSelectedFlow, id);
      set({
        editorModel: reactiveModel(editorModel),
        editorDirty: true,
        editorSelectedStep: editorSelectedStep === id ? null : editorSelectedStep,
      });
      get()._revalidateEditor();
      return true;
    },

    // Persist the model back to its source file.
    //  - COMP-PIPE-EDIT-6: sends baseHash for optimistic-concurrency; omits
    //    flowName when the save scope is latched to 'spec' (server writes every
    //    flow). Overwrite checks the disk version that raised the conflict. A pending or
    //    unparseable YAML-pane buffer BLOCKS the save (no POST) — saving then would
    //    persist the stale model instead of the visible buffer (data-loss path).
    //  - On a 409 conflict, dirty is preserved and editorConflict is set.
    //  - On success, editorSpecHash is updated and the scope is reset to 'flow'.
    saveSpec: async ({ force = false } = {}) => {
      const {
        editorModel, editorSpecFile, editorSelectedFlow, editorReadOnly,
        editorSaveScope, editorSpecHash, editorYamlBuffer, editorYamlError,
        editorErrors, editorWorkspace, editorSpecText, editorConflict,
      } = get();
      if (!editorModel || !editorSpecFile || editorReadOnly) {
        return { error: 'No editable spec loaded' };
      }
      // Block while the YAML pane holds pending/unparseable text — it must flush
      // to the model first or the save would persist the stale model.
      if (editorYamlBuffer != null || editorYamlError) {
        const message = 'Resolve the YAML pane (let it parse) before saving';
        get()._surfaceEditorError(message);
        return { error: message };
      }
      // COMP-PIPE-EDIT-6 (Codex fix): gate validation IN the action so all callers
      // — including force/overwrite via resolveConflict — respect it. The UI Save
      // button is disabled on errors, but force bypassed that, letting overwrite
      // persist an invalid spec. No POST when any validation error stands.
      if ((editorErrors?.errors?.length || 0) > 0) {
        return { error: 'Resolve validation errors before saving' };
      }
      set({ editorSaveRefusal: null });
      const sentText = JSON.stringify(editorModel); // the model is edited in place, also while the answer is awaited
      const sentUndo = get().chatUndo;
      const savedFlow = editorSaveScope === 'spec' ? null : editorSelectedFlow;
      const body = { file: editorSpecFile, model: editorModel };
      if (editorSaveScope !== 'spec') body.flowName = editorSelectedFlow;
      else body.wholeSpec = true; // every key of the workflow is written, a flow taken out here goes from the file
      if (editorSpecHash != null) body.baseHash = editorSpecHash;
      if (force) {
        const version = editorConflict ? editorConflict.currentHash : editorSpecHash;
        if (!version) return { error: 'The current file could not be verified. Save again to check it before overwriting.' };
        body.force = true;
        if (editorSpecText != null && editorSpecHash) body.baseText = editorSpecText;
        body.overwriteHash = version;
      }
      const res = await wsFetch('/api/pipeline/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      let data;
      try { data = await res.json(); } catch { data = {}; }
      // Another spec was opened meanwhile: the answer is about the kept edit, never about what is open now.
      if (get().editorSpecFile !== editorSpecFile || get().editorWorkspace !== editorWorkspace) {
        const key = asideKey(editorWorkspace, editorSpecFile);
        const kept = get().editorAside[key];
        if (res.ok && data?.ok && kept) {
          if (kept.editorYamlBuffer == null && JSON.stringify(kept.editorModel) === sentText) get().dropAside(key);
          else { // edited after the save was sent: it stays, as an edit of the version just written
            const sent = JSON.parse(sentText);
            anchorRenames(kept.editorModel, sent, savedFlow);
            set({ editorAside: { ...get().editorAside, [key]: { ...kept, ...savedBase(data, kept, sent, force && savedFlow) } } });
          }
        }
        return res.ok ? data : { error: data?.error || `HTTP ${res.status}` };
      }
      // 409 → disk diverged from baseHash. Keep dirty, record the conflict.
      if (res.status === 409 || data?.conflict) {
        set({ editorConflict: { currentHash: data?.currentHash ?? null } });
        return { error: data?.error || 'Spec changed on disk', conflict: true, currentHash: data?.currentHash };
      }
      if (!res.ok) {
        const error = data?.error || `HTTP ${res.status}`;
        if (data?.detail) console.error('[vision] The workflow was not saved:', data.detail);
        // 422: the engine refused the workflow. The edits stay here, the file stays as it is.
        if (res.status === 422) set({ editorSaveRefusal: error });
        return { error };
      }
      if (data && data.ok) {
        // After persisting, the disk node ids now equal the model ids for the
        // saved flow, so drop its rename hints — a later rename must re-anchor to
        // the now-current id (else save→rename→save would miss the disk node).
        const now = get().editorModel;
        const editedSince = JSON.stringify(now) !== sentText;
        const sent = JSON.parse(sentText);
        anchorRenames(now, sent, savedFlow);
        set({
          editorModel: reactiveModel(now),
          // What was edited after the save was sent is still unsaved, with the save scope it needs.
          ...(!editedSince && { editorDirty: false, editorSaveScope: 'flow' }),
          ...((!editedSince || get().chatUndo === sentUndo) && { chatUndo: null }),
          ...savedBase(data, get(), sent, force && savedFlow),
        });
      }
      return data;
    },

    // ── COMP-PIPE-EDIT-6: YAML pane buffer + flush ─────────────────────────
    // Stash raw pane text as a pending buffer (text may diverge from the model
    // mid-type / on parse error). flushYaml() reconciles it into the model.
    // What was said about the text before is taken back with it: it does not speak of the new one.
    setYamlBuffer: (text) => set(({ editorYamlError: said, editorErrors }) => ({
      editorYamlBuffer: text,
      editorYamlError: null,
      ...(said && { editorErrors: { ...editorErrors, errors: (editorErrors?.errors || []).filter((e) => e !== said) } }),
    })),

    // Parse the pending buffer → model. On success: replace the model, reconcile
    // the selected flow, validate SPEC-WIDE, latch the save scope to 'spec', and
    // clear the buffer. On parse error, or for a part the editor cannot keep: keep the model, surface the message inline
    // and record editorYamlError (the buffer stays pending). No-op when nothing is
    // buffered or the spec is read-only.
    flushYaml: () => {
      const { editorModel, editorYamlBuffer, editorReadOnly, editorSelectedFlow } = get();
      if (editorModel == null || editorReadOnly) return false;
      if (editorYamlBuffer == null) return false;
      let parsed;
      try {
        parsed = YAML.parse(editorYamlBuffer);
      } catch (err) {
        const message = `YAML parse error: ${err?.message || err}`;
        set({ editorYamlError: message });
        get()._surfaceEditorError(message);
        return false;
      }
      // What the editor cannot keep is refused while the text is still here, never dropped (A05-N9).
      const loss = paneLoss(editorYamlBuffer, parsed);
      if (loss) {
        set({ editorYamlError: loss });
        get()._surfaceEditorError(loss);
        return false;
      }
      const model = keepBuiltInContract(specToModel(parsed), editorModel);
      const editableFlows = listEditableFlows(model._doc);
      // Reconcile the selected flow: if it vanished, re-point to the first editable.
      const selectedFlow = editableFlows.includes(editorSelectedFlow)
        ? editorSelectedFlow
        : (editableFlows[0] || null);
      set({
        editorModel: reactiveModel(model),
        editorSelectedFlow: selectedFlow,
        editorDirty: true,
        editorSaveScope: 'spec',
        editorYamlBuffer: null,
        editorYamlError: null,
        editorErrors: validateSpecWide(model, editableFlows, selectedFlow),
      });
      return true;
    },

    // ── COMP-PIPE-EDIT-CHAT-PANE-1: spec chat actions ──────────────────────
    // A turn sends the IN-MEMORY yaml (unsaved edits included); the server never reads
    // the spec file and never writes it. A proposal only changes anything through
    // applyChatProposal, which goes through setYamlBuffer + flushYaml like the YAML pane.
    _chatPatch: (file, patch) => set(s => ({
      chatByFile: { ...s.chatByFile, [file]: { messages: [], busy: false, error: null, ...(s.chatByFile[file] || {}), ...patch } },
    })),

    // Fetch a spec's stored history ONCE. The server keeps only a one-line summary of past
    // proposals, so reloading on every pane switch would wipe a live proposal card (and its
    // Revert button). After the first load the store is the source of truth.
    loadChat: async (file) => {
      if (!file || get().chatByFile[file]?.loaded) return;
      const workspace = get().editorWorkspace;
      const data = await apiCall(`/api/pipeline/chat?file=${encodeURIComponent(file)}`);
      if (get().editorWorkspace !== workspace) return;
      if (get().chatByFile[file]?.loaded || !Array.isArray(data?.messages)) return;
      // A turn that started while the GET was in flight owns the live messages (its proposal
      // card is not in the stored summary), so keep them and mark the history as loaded.
      if (get().chatByFile[file]?.busy) { get()._chatPatch(file, { loaded: true }); return; }
      get()._chatPatch(file, { messages: data.messages, error: null, loaded: true });
    },

    sendChat: async (text) => {
      const { editorSpecFile: file, editorModel, editorSelectedFlow, editorSelectedStep, editorErrors } = get();
      const message = String(text || '').trim();
      if (!file || !editorModel || !message || get().chatByFile[file]?.busy) return;
      const yaml = serializeSpec(editorModel);
      if (estimateChatTokens(yaml, message) > MAX_CHAT_INPUT_TOKENS) {
        get()._chatPatch(file, { error: `This spec is too large to chat about (the cap is ${MAX_CHAT_INPUT_TOKENS} tokens).` });
        return;
      }
      const baseHash = await hashText(yaml);
      const prior = get().chatByFile[file]?.messages || [];
      get()._chatPatch(file, {
        busy: true, error: null,
        messages: [...prior, { role: 'user', text: message }, { role: 'assistant', text: '', streaming: true }],
      });
      const { editorWorkspace } = get();
      const elsewhere = () => get().editorWorkspace !== editorWorkspace; // the server keeps the answer for its own project
      const finish = (patch) => {
        if (elsewhere()) return;
        const msgs = (get().chatByFile[file]?.messages || []).slice();
        const last = msgs[msgs.length - 1];
        if (last?.streaming) msgs.pop();
        get()._chatPatch(file, { busy: false, messages: msgs, ...patch });
      };
      const onLine = (line) => {
        if (elsewhere()) return;
        let ev; try { ev = JSON.parse(line); } catch { return; }
        if (ev.type === 'delta') {
          const msgs = (get().chatByFile[file]?.messages || []).slice();
          const last = msgs[msgs.length - 1];
          if (last?.streaming) msgs[msgs.length - 1] = { ...last, text: last.text + String(ev.text || '') };
          get()._chatPatch(file, { messages: msgs });
        } else if (ev.type === 'final') {
          const msgs = (get().chatByFile[file]?.messages || []).slice();
          msgs[msgs.length - 1] = { role: 'assistant', text: ev.reply || '', proposal: ev.proposal || null, applied: false };
          get()._chatPatch(file, { busy: false, messages: msgs });
        } else if (ev.type === 'error') {
          finish({ error: ev.cancelled ? null : (ev.error || 'Chat failed') });
        }
      };
      try {
        const res = await wsFetch('/api/pipeline/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            file, message, yaml, baseHash,
            selectedFlow: editorSelectedFlow, selectedStep: editorSelectedStep,
            errors: editorErrors?.errors || [],
          }),
        });
        if (!res.ok) {
          let body = {}; try { body = await res.json(); } catch { /* HTML 413 from the global parser */ }
          finish({ error: res.status === 413 ? (body.error || 'This spec is too large to chat about.') : (body.error || `HTTP ${res.status}`) });
          return;
        }
        const reader = res.body?.getReader?.();
        if (!reader) throw new Error('chat response has no readable body');
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
        }
        if (buf.trim()) onLine(buf);
        if (!elsewhere() && get().chatByFile[file]?.busy) finish({ error: 'The reply ended early' });
      } catch (err) {
        finish({ error: err?.message || String(err) });
      }
    },

    cancelChat: async () => {
      const file = get().editorSpecFile;
      if (!file) return;
      await wsFetch('/api/pipeline/chat/cancel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file }),
      });
    },

    clearChat: async () => {
      const file = get().editorSpecFile;
      if (!file) return;
      await wsFetch(`/api/pipeline/chat?file=${encodeURIComponent(file)}`, { method: 'DELETE' });
      get()._chatPatch(file, { messages: [], error: null, busy: false, loaded: true });
      set({ chatUndo: null });
    },

    // Apply message `index`'s proposal in memory. Three locks: valid + not stale + no pending
    // YAML pane buffer. Never writes the file. Returns { ok } or { error }.
    applyChatProposal: async (index) => {
      const { editorSpecFile: file, editorModel, editorReadOnly, editorYamlBuffer, editorYamlError, editorDirty, editorSaveScope } = get();
      const proposal = get().chatByFile[file]?.messages?.[index]?.proposal;
      const currentYaml = serializeSpec(editorModel);
      const reason = applyBlockReason({
        proposal, readOnly: editorReadOnly,
        bufferPending: editorYamlBuffer != null || !!editorYamlError,
        currentHash: editorModel ? await hashText(currentYaml) : null,
      });
      if (reason) return { error: reason };
      get().setYamlBuffer(withoutComments(proposal.yaml));
      if (!get().flushYaml()) {
        const why = String(get().editorYamlError ?? '').replace(/^Not taken over yet, your text is still here\. /, '');
        get().setYamlBuffer(null);
        return { error: `The proposal was not applied, your workflow is as it was. ${why} Ask the chat for a new one.`.replace(/ {2,}/g, ' ') };
      }
      set({ chatUndo: { file, index, yaml: currentYaml, appliedYaml: serializeSpec(get().editorModel), dirty: editorDirty, scope: editorSaveScope } });
      const msgs = get().chatByFile[file].messages.map((m, i) => (i === index ? { ...m, applied: true } : m));
      get()._chatPatch(file, { messages: msgs });
      return { ok: true };
    },

    // One-level undo of the last Apply: flush the captured YAML back, then restore the dirty
    // flag and save scope it had, so reverting an edit on a clean spec leaves the spec clean.
    // Refuses once the model is no longer what Apply produced (or a YAML buffer is pending),
    // because the restore would silently discard those later edits.
    revertChatProposal: () => {
      const undo = get().chatUndo;
      if (!undo || undo.file !== get().editorSpecFile) return { error: 'Nothing to revert' };
      const { editorModel, editorYamlBuffer, editorYamlError } = get();
      const reason = revertBlockReason({ undo, currentYaml: editorModel ? serializeSpec(editorModel) : null, bufferPending: editorYamlBuffer != null || !!editorYamlError });
      if (reason) return { error: reason };
      get().setYamlBuffer(undo.yaml);
      if (!get().flushYaml()) {
        get().setYamlBuffer(null);
        return { error: 'Could not restore the previous spec' };
      }
      set({ editorDirty: undo.dirty, editorSaveScope: undo.scope, chatUndo: null });
      const msgs = (get().chatByFile[undo.file]?.messages || []).map((m, i) => (i === undo.index ? { ...m, applied: false } : m));
      get()._chatPatch(undo.file, { messages: msgs });
      return { ok: true };
    },

    // ── COMP-PIPE-EDIT-6: conflict resolution ──────────────────────────────
    // 'reload'   → discard local edits, re-fetch the spec from disk.
    // 'overwrite'→ re-save over the revision that triggered the prompt.
    // The banner is cleared ONLY after the resolution actually succeeds — a
    // blocked/failed overwrite (e.g. a pending YAML buffer) or a failed re-fetch
    // leaves the conflict unresolved, so keep the banner and surface the error.
    // (loadSpecForEdit resets editorConflict to null itself on a successful load.)
    resolveConflict: async (mode) => {
      const { editorSpecFile } = get();
      if (mode === 'reload') {
        if (!editorSpecFile) return null;
        return get().loadSpecForEdit(editorSpecFile); // clears conflict on success
      }
      if (mode === 'overwrite') {
        const res = await get().saveSpec({ force: true }); // clears conflict on ok
        return res;
      }
      return { error: `Unknown conflict resolution "${mode}"` };
    },

    // ── COMP-PIPE-EDIT-5: collapse / expand sub-flows ──────────────────────
    // Collapse the given step ids in the selected flow into a new sub-flow.
    // On reject ({ ok:false }) surface the reason; on success replace the model,
    // mark dirty, latch the save scope to 'spec' (a collapse touches two flows),
    // and revalidate. No-op when nothing is loaded or read-only.
    collapseSelectedToSubflow: (stepIds, newName) => {
      const { editorModel, editorSelectedFlow, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return false;
      const result = collapseToSubflow(editorModel, editorSelectedFlow, stepIds, newName);
      if (!result.ok) {
        get()._surfaceEditorError(result.reason || 'Cannot collapse the selected steps');
        return false;
      }
      set({
        editorModel: reactiveModel(editorModel),
        editorDirty: true,
        editorSaveScope: 'spec',
        editorSelectedStep: null,
      });
      get()._revalidateEditor();
      return true;
    },

    // Expand a sub-flow == open it for editing (reuse the flow switcher).
    expandSubflow: (flowName) => { if (flowName) get().selectFlow(flowName); },

    // ── COMP-PIPE-EDIT-6: external on-disk change ──────────────────────────
    // Reacts to a vision-WS specChanged for the OPEN spec. Auto-reload (refresh
    // model + hash) ONLY when the editor is truly clean. "Clean" means no model
    // edits AND no in-flight YAML-pane buffer: a pane edit doesn't set
    // editorDirty until flushYaml succeeds, so treating editorDirty alone as the
    // signal would discard a pending/unparseable buffer mid-debounce. Any pending
    // work (dirty OR a buffer OR a parse error) raises a conflict banner instead.
    handleSpecChanged: async ({ currentHash } = {}) => {
      const { editorSpecFile, editorSpecHash, editorWorkspace, editorConflict } = get();
      if (!editorSpecFile || editorConflict) return;
      if (currentHash && currentHash === editorSpecHash) return;
      if (isClean(get())) return get().loadSpecForEdit(editorSpecFile, { newHash: currentHash ?? null });
      if (!currentHash) {
        const data = await apiCall(`/api/pipeline/spec?file=${encodeURIComponent(editorSpecFile)}`, undefined, { silent: true });
        const state = get();
        if (state.editorWorkspace !== editorWorkspace || state.editorSpecFile !== editorSpecFile ||
            state.editorConflict || state.editorSpecHash !== editorSpecHash || leftProject(editorWorkspace)) return;
        currentHash = data?.hash;
        if (currentHash && currentHash === editorSpecHash) return;
      }
      set({ editorConflict: { currentHash: currentHash ?? null } });
      return undefined;
    },

    // ── COMP-PIPE-EDIT-3: dependency wiring ────────────────────────────────
    // Surface a transient editor error message: on top, and each message once.
    // The optional stepId pins the message to a node's inline-warning list.
    _surfaceEditorError: (message, stepId) => {
      set(s => {
        const onTop = (list) => [message, ...(list || []).filter((said) => said !== message)];
        const prevWarn = s.editorErrors?.warningsByStepId || {};
        const warningsByStepId = stepId
          ? { ...prevWarn, [stepId]: onTop(prevWarn[stepId]) }
          : prevWarn;
        return {
          editorErrors: {
            errors: onTop(s.editorErrors?.errors),
            warningsByStepId,
          },
        };
      });
    },

    // Add `depId` to a step's depends_on. Guards with wouldCreateCycle FIRST;
    // if it would cycle (or the lib add returns false — self/dup/dangling) the
    // model is NOT mutated and a transient message is surfaced. Edge semantics:
    // the canvas draws source→target as "target depends_on source", so connecting
    // producer→consumer calls addDependency(consumerId, producerId).
    addDependency: (stepId, depId) => {
      const { editorModel, editorSelectedFlow, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return false;
      if (wouldCreateCycle(editorModel, editorSelectedFlow, stepId, depId)) {
        get()._surfaceEditorError(
          `Cannot add dependency "${stepId}" → "${depId}": would create a cycle`,
          stepId,
        );
        return false;
      }
      const added = addDependencyInModel(editorModel, editorSelectedFlow, stepId, depId);
      if (!added) {
        get()._surfaceEditorError(
          `Cannot add dependency "${stepId}" → "${depId}": invalid (self-edge, duplicate, or missing step)`,
          stepId,
        );
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    removeDependency: (stepId, depId) => {
      const { editorModel, editorSelectedFlow, editorReadOnly } = get();
      if (!editorModel || !editorSelectedFlow || editorReadOnly) return false;
      const removed = removeDependencyInModel(editorModel, editorSelectedFlow, stepId, depId);
      if (!removed) return false;
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    // ── COMP-PIPE-EDIT-4: contract editing ─────────────────────────────────
    // Each wraps a (throwing) lib helper; on throw the message is surfaced into
    // editorErrors and nothing mutates, mirroring the deleteStep blocked path.
    addContract: (name) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      try {
        addContractInModel(editorModel, name);
      } catch (err) {
        get()._surfaceEditorError(err.message);
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    renameContract: (oldName, newName) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      if (!newName || oldName === newName) return false;
      try {
        renameContractInModel(editorModel, oldName, newName);
      } catch (err) {
        get()._surfaceEditorError(err.message);
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    // Blocked (surfaced, no mutation) when any of the three ref sites still
    // names the contract — surfaces canDeleteContract's reason, like deleteStep.
    deleteContract: (name) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      const check = canDeleteContract(editorModel, name);
      if (!check.ok) {
        get()._surfaceEditorError(check.reason);
        return false;
      }
      deleteContractInModel(editorModel, name);
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    setContractField: (name, fieldName, fieldSpec) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      try {
        setContractFieldInModel(editorModel, name, fieldName, fieldSpec);
      } catch (err) {
        get()._surfaceEditorError(err.message);
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    removeContractField: (name, fieldName) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      try {
        removeContractFieldInModel(editorModel, name, fieldName);
      } catch (err) {
        get()._surfaceEditorError(err.message);
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    renameContractField: (name, oldField, newField) => {
      const { editorModel, editorReadOnly } = get();
      if (!editorModel || editorReadOnly) return false;
      if (!newField || oldField === newField) return false;
      try {
        renameContractFieldInModel(editorModel, name, oldField, newField);
      } catch (err) {
        get()._surfaceEditorError(err.message);
        return false;
      }
      set({ editorModel: reactiveModel(editorModel), editorDirty: true });
      get()._revalidateEditor();
      return true;
    },

    // ── COMP-PIPE-EDIT-7: save-as-template ─────────────────────────────────
    // POST the current model as a NEW pipelines/<file>.stratum.yaml. Returns the
    // server response (incl. { error } on 409 id-collision / overwrite refusal).
    // Never clears editorDirty (the source file is unchanged by a template save).
    saveAsTemplate: async ({ filename, metadata }) => {
      const { editorModel, editorErrors, editorYamlBuffer, editorYamlError } = get();
      if (!editorModel) return { error: 'No spec loaded' };
      // COMP-PIPE-EDIT-6 (Codex fix): block while the YAML pane holds pending or
      // unparseable text — publishing then would persist the stale model, not the
      // visible buffer. Mirrors the saveSpec buffer gate; the action enforces it so
      // all callers are protected, not just the disabled UI button.
      if (editorYamlBuffer != null || editorYamlError) {
        return { error: 'Resolve the YAML pane (let it parse) before saving as a template' };
      }
      // Never publish a template that fails validation (mirrors the saveSpec gate;
      // the UI also disables the button, this is the defense-in-depth backstop).
      if ((editorErrors?.errors?.length || 0) > 0) {
        return { error: 'Resolve validation errors before saving as a template' };
      }
      return apiCall('/api/pipeline/save-as-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, model: editorModel, metadata }),
      }, { silent: true });
    },

    setFeatureTimeline: (updater) => set(s => ({
      featureTimeline: typeof updater === 'function' ? updater(s.featureTimeline) : updater,
    })),

    setSelectedPhase: (phase) => {
      set({ selectedPhase: phase });
      try {
        if (phase) localStorage.setItem('compose:selectedPhase', phase);
        else localStorage.removeItem('compose:selectedPhase');
      } catch { /* ignore */ }
    },

    updateItemPosition: (id, position) => {
      set(s => ({ items: s.items.map(item => item.id === id ? { ...item, position } : item) }));
    },

    // REST mutations
    createItem: (data) => apiCall('/api/vision/items', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }),

    /** `was`: the fields as they were when the edit began. Without it, as this page shows them now. */
    updateItem: async (id, data, was) => {
      const seen = was ?? fieldsOf(get().items.find((item) => item.id === id), data);
      const answer = await apiCall(`/api/vision/items/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, was: seen }),
      });
      if (refusedForChange(answer)) set((s) => ({ items: s.items.map((item) => (item.id === id ? readableItem(answer.item) : item)) }));
      return answer;
    },

    deleteItem: (id) => apiCall(`/api/vision/items/${id}`, { method: 'DELETE' }),

    createConnection: (data) => apiCall('/api/vision/connections', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }),

    deleteConnection: (id) => apiCall(`/api/vision/connections/${id}`, { method: 'DELETE' }),

    // Fix r1 (M2, H1): ONE decision per gate in flight, for every surface (drawer, ops strip, item panel): a second call while
    // the first is pending sends nothing and answers `{error, inFlight}`. `workspaceId` (the drawer row's workspace) goes in
    // the body; the server refuses it when its store is another workspace's.
    // COMP-UI-GATES-IN-DRAWER-1 fix r2 (one door): every surface's gate decision (alert drawer, item panel, ops strip,
    // dashboard) comes through here. The decision is about a scoped gate (`composeGateRef`): the workspace the caller names
    // (the drawer row's), else the workspace whose records the store holds (`snapshotWorkspace`, the server's stamp). It
    // is refused here, before any request, when the records are not placed yet, are another project's than the one named,
    // or are not the open project's; the server refuses the same (409) for a body that names no or another workspace.
    // Refuse a missing workspace. Never substitute the active project for the one that opened a confirmation.
    gateDecisionRefusal: (ref) => gateDecisionRefusal(ref, get().snapshotWorkspace, getWorkspaceId()),

    resolveGate: async (gateId, outcome, comment, { workspaceId, reviewVersion, unread } = {}) => {
      if (unread) return { error: unread }; // the file changed and this surface did not show it (shared/gateDecision.js)
      const ref = composeGateRef(workspaceId, gateId);
      const refused = gateDecisionRefusal(ref, get().snapshotWorkspace, getWorkspaceId());
      if (refused) {
        console.warn(`[vision] gate decision for ${gateId} refused before sending: ${refused}`);
        return { error: refused, workspaceMismatch: true };
      }
      // M2 (r2): one decision in flight per SCOPED gate, so project A's send never blocks project B's same id.
      const evidence = reviewVersion ?? get().gates.find(g => g.id === gateId)?.reviewVersion;
      const key = gateRefKey(ref);
      if (refs.resolvingIds.has(key)) return { error: 'A decision for this gate is already being sent', inFlight: true };
      refs.resolvingIds.add(key);
      refs.pendingResolveIds.add(gateId);
      try {
        const data = await apiCall(`/api/vision/gates/${encodeURIComponent(gateId)}/resolve`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outcome, comment, workspaceId: ref.workspaceId, reviewVersion: evidence }),
        });
        const decision = normalizeGateOutcome(outcome);
        if (evidence && !data.error && !data.alreadyResolved &&
            (data.gateId !== gateId || normalizeGateOutcome(data.gateOutcome) !== decision || data.reviewedVersion !== evidence || !Number.isFinite(Date.parse(data.resolvedAt)))) {
          refs.pendingResolveIds.delete(gateId);
          return { error: 'Decision receipt unconfirmed. Check the gate before trying again.', checkedGate: await reconcileGate(ref) };
        }
        if (data.error || data.alreadyResolved) refs.pendingResolveIds.delete(gateId);
        // Mark or re-read the gate before releasing its guard, even when a broadcast is late.
        if (!data.error && !data.alreadyResolved) markGate(ref, { status: 'resolved', outcome: decision, resolvedAt: data.resolvedAt ?? new Date().toISOString(), reviewedVersion: data.reviewedVersion });
        else return { ...data, checkedGate: await reconcileGate(ref) };
        return data;
      } catch {
        refs.pendingResolveIds.delete(gateId);
        return { error: 'Network error', checkedGate: await reconcileGate(ref) };
      } finally {
        refs.resolvingIds.delete(key);
      }
    },

    updateSettings: settingsWrites.update,
    resetSettings: settingsWrites.reset,
    saveSettingsDraft: settingsWrites.saveDraft,
    applySettingsDraft: settingsWrites.applyDraft,
    discardSettingsDraft: settingsWrites.discardDraft,
  };
});

// ─── HMR teardown ────────────────────────────────────────────────────────────
// P2 fix: clean up WebSocket, timers, and intervals on hot reload so the old
// module instance doesn't leak alongside the new one.

const stopGuard = guardUnsaved(() => holdsUnsavedEdit(useVisionStore.getState()));

function teardown() {
  stopGuard();
  refs.disposed = true;
  if (refs.ws) { try { refs.ws.close(); } catch { /* ignore */ } refs.ws = null; }
  if (refs.changeTimer) { clearTimeout(refs.changeTimer); refs.changeTimer = null; }
  if (refs.sessionEndTimer) { clearTimeout(refs.sessionEndTimer); refs.sessionEndTimer = null; }
  if (refs.buildPollInterval) { clearInterval(refs.buildPollInterval); refs.buildPollInterval = null; }
  if (refs.recentErrorsInterval) { clearInterval(refs.recentErrorsInterval); refs.recentErrorsInterval = null; }
}

if (import.meta.hot) {
  import.meta.hot.dispose(teardown);
}
