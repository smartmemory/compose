/**
 * gatePublishers.js — COMP-SUBAPP-ATTENTION-1 (row 307): the two gate publishers into the host attention sink
 * (subappHost.js `attentionSink`), so Stratum's waiting gates and Compose's own pending gates reach the cockpit inbox beside
 * Cadence's rows. Publishers live in Compose and read the data the panes read, independent of which room is open: the
 * Stratum poller calls the Compose Stratum client's `listGates` (the GatesInbox's own read) on the notify cadence, and App
 * publishes the vision store's `gates`. No React here; nothing in this file resolves, approves or dismisses a gate, and no row
 * carries a `gateToken`: a row carries the ids for navigation and the recorded project for display and grouping.
 * COMP-SUBAPP-ATTENTION-FU-2: a row key names ONE gate instance, `<source>:<scope>:<gate>:<round>` (`gateKeyOf` reads it
 * back), and every publish carries its scope, so an answer from another round or another project is never this gate's answer.
 */
// Imports only the pure lib rule: notifyLogic.js imports this file (its sink adapter merges these rows), never the other way round.
import { gateClosure, isPendingGate } from '../../../../lib/gate-state.js';
import { itemTitle } from '../../../../lib/item-record.js';
import { fnv1a } from '../../../../lib/notify-entry.js';
import { isOpenBuild } from '../../../lib/pipeline-steps.js';
import { designCode, gateItemFinder } from '../../roadmap/reader/decisionPaths.js';

/** Age in seconds of an ISO time, null when unparseable (moved here from notifyLogic.js, which imports it back). */
export const ageSince = (iso, now) => {
  const t = Date.parse(iso ?? '');
  return Number.isFinite(t) ? Math.max(0, (now - t) / 1000) : null;
};

export const STRATUM_SOURCE = 'stratum';
export const COMPOSE_SOURCE = 'compose-gates';
export const STRATUM_LABEL = 'stratum gates';
export const COMPOSE_LABEL = 'compose gates';
export const GATE_KINDS = new Set(['stratum-gate', 'compose-gate']);

const str = (v) => (typeof v === 'string' && v !== '' ? v : null);
const at = (iso) => (Number.isFinite(Date.parse(iso ?? '')) ? iso : null);

/**
 * Stratum `PendingGate[]` (stratum/ui/src/data-client.ts) -> inbox rows; `dropped` counts gates with no run or step id
 * (they cannot be opened, so the poller names them in a WARNING instead of inventing a key).
 */
export function stratumGateRows(gates, now = Date.now()) {
  const list = (Array.isArray(gates) ? gates : []).filter((g) => !g?.stopped); // nobody waits for those (server/gate-by-run.js)
  const rows = [];
  for (const g of list) {
    const runId = str(g?.runId);
    const stepId = str(g?.stepId);
    if (!runId || !stepId) continue;
    const sinceAt = at(g.waitingSince);
    rows.push({
      // FU-2: the round is part of the identity: a revised gate's next round is a new gate, never the dismissed one.
      key: `stratum-gate:${runId}:${stepId}:${Number.isInteger(g.round) && g.round >= 0 ? g.round : 0}`,
      kind: 'stratum-gate',
      severity: 'warn',
      title: `${str(g.flowName) ?? 'A workflow'}: the step "${stepId}" needs approval`,
      project: { root: str(g.project?.root), name: str(g.project?.name) },
      approvalProject: ['here', 'elsewhere'].includes(g.approvalProject?.placement) &&
        ['build', 'folder'].includes(g.approvalProject.kind)
        ? { placement: g.approvalProject.placement, kind: g.approvalProject.kind }
        : { placement: 'unverified' },
      // A05-F3: Stratum's gates are every project's; the row names whose (Stratum's `project.name`, absent when not recorded).
      detail: `Nothing has failed. The run goes on when you approve the step, or you send it back or stop the run${Number.isFinite(g.round) && g.round > 0 ? ` (round ${g.round})` : ''} · ${str(g.project?.name) ?? 'project not recorded'}`,
      since: sinceAt ? ageSince(sinceAt, now) : null,
      sinceAt,
      ...(sinceAt ? { textHash: fnv1a(sinceAt) } : {}), // A08-F3: waiting anew = the source changed
      sourceLabel: STRATUM_LABEL,
      action: 'stratum',
      runId,
      stepId,
      round: Number.isInteger(g.round) && g.round >= 0 ? g.round : 0,
    });
  }
  return { rows, dropped: list.length - rows.length };
}

/**
 * A gate that can still be decided. Fix r1 (M1): `status` decides when it is present: an `expired` gate (the server's lazy
 * expiry sets only the status, server/vision-routes.js) has no `resolvedAt` and is NOT pending; a resolve of it is refused.
 * Only a gate with no status at all falls back to "never resolved".
 */
export { isPendingGate };
const gateRound = (g) => (Number.isInteger(g?.round) && g.round >= 0 ? g.round : 0);

/**
 * COMP-UI-GATES-IN-DRAWER-1 fix r2 (one door): THE scoped reference to a Compose gate, `{workspaceId, gateId}`. A gate id
 * alone is not an identity (`<flow>:<step>:<round>` repeats across projects, and a UUID says nothing of its project), so
 * every producer (the row, its key, its Open target) and every consumer (the drawer, the store's resolve, its in-flight
 * guard) takes the pair from here. Null when either half is missing: an unplaced gate is nobody's to decide.
 */
export function composeGateRef(workspaceId, gateId) {
  return str(workspaceId) && str(gateId) ? { workspaceId, gateId } : null;
}
/** One string per scoped gate (in-flight guard, maps). */
export const gateRefKey = (ref) => (ref ? `${ref.workspaceId}\u0000${ref.gateId}` : null);

/**
 * A Compose gate's row key, built from its reference: `compose-gate@<workspaceId>/<gateId>`, both halves URI-encoded, so
 * the key splits back into exactly the pair it was made from whatever the gate id looks like (composite, UUID, anything).
 * Fix r2 (UUID regression): the r1 key `compose-gate:<ws>:<gateId>` was read back by counting colons, which classed a UUID
 * gate's key as legacy and left the drawer without a workspace.
 */
const COMPOSE_KEY = 'compose-gate@';
export const composeGateKey = (scope, gateId) => `${COMPOSE_KEY}${encodeURIComponent(scope)}/${encodeURIComponent(gateId)}`;

/**
 * Who answers for a gate key: `{source, label, scope, gateId?}`, or null for a key that is not a gate's. `scope` is null for
 * Stratum (its run ids are global) and the workspace id for Compose. Any `compose-gate:` key was written by an older build
 * (pre-FU-2 `<flow>:<step>:<round>`, or r1's colon form): `legacy: true`, decided by its prefix alone, never by its shape;
 * any Compose answer covers it, so its dismissal is released once and the key never comes back. Never throws.
 */
export function gateKeyOf(key) {
  const k = String(key ?? '');
  if (k.startsWith('stratum-gate:')) return { source: STRATUM_SOURCE, label: STRATUM_LABEL, scope: null, legacy: false };
  const legacy = { source: COMPOSE_SOURCE, label: COMPOSE_LABEL, scope: null, legacy: true };
  if (k.startsWith('compose-gate:')) return legacy;
  if (!k.startsWith(COMPOSE_KEY)) return null;
  const parts = k.slice(COMPOSE_KEY.length).split('/');
  if (parts.length !== 2) return legacy;
  try {
    const scope = decodeURIComponent(parts[0]);
    const gateId = decodeURIComponent(parts[1]);
    return scope && gateId ? { source: COMPOSE_SOURCE, label: COMPOSE_LABEL, scope, gateId, legacy: false } : legacy;
  } catch {
    return legacy;
  }
}

/**
 * COMP-UI-GATES-IN-DRAWER-1 (audit #13, second half): when the last build started, `{at, flowId}`, or null when no build is
 * known. The newer of the active build record (`activeBuild`, kept after a build ends) and the newest build-history row.
 */
export function lastBuildStart(activeBuild, buildHistory) {
  let best = null;
  const consider = (b, live) => {
    const t = Date.parse(b?.startedAt ?? '');
    if (Number.isFinite(t) && (!best || t > best.t)) best = { t, at: b.startedAt, flowId: str(b.flowId), live };
  };
  consider(activeBuild, isOpenBuild(activeBuild?.status));
  for (const b of Array.isArray(buildHistory) ? buildHistory : []) consider(b, false);
  return best ? { at: best.at, flowId: best.flowId, live: best.live } : null;
}

/**
 * Fix r1 (H2): the last build start of the workspace `scope` only. The store tags `activeBuild` and `buildHistory` with the
 * workspace each was read for (`activeBuildWorkspace`, `buildHistoryWorkspace`); a list read for another project, or one with
 * no tag, is not this project's history and never cuts this project's gates.
 */
export function scopedLastBuild(state, scope) {
  if (!state || typeof scope !== 'string' || scope === '') return null;
  const active = state.activeBuildWorkspace === scope ? state.activeBuild : null;
  const history = state.buildHistoryWorkspace === scope ? state.buildHistory : [];
  const last = lastBuildStart(active, history);
  if (!last || state.activeBuildWorkspace !== scope) return last;
  // A newer start is not evidence that another run ended. Keep each live
  // neighbor's question until that run ends, including when history is newer.
  const liveRuns = [active, ...(Array.isArray(state.otherBuilds) ? state.otherBuilds : [])]
    .filter(build => isOpenBuild(build?.status) && str(build.flowId) && !(last.live && build.flowId === last.flowId))
    .map(build => build.flowId);
  return liveRuns.length ? { ...last, liveRuns } : last;
}

/**
 * #13 (G3): a pending gate created before the last build started is stale (an abandoned run's gate, 100+ days old on the
 * audit's project); it is left out of the drawer, so the chip count leaves it too. A gate with no readable time stays (it
 * cannot be judged). The explicit waiting list retains it, even before it has an item.
 * Fix r1 (M6): a same-flow gate is no longer kept by its flow id alone. It stays only while that build is LIVE (`running` or
 * `waiting_gate`): a resumed build waits on the gate it already had, whose `createdAt` predates the resume (the create route
 * answers the existing gate, server/vision-routes.js). Once that build has ended, its older gates are stale like any other.
 */
export function isStaleGate(g, lastBuild) {
  if (!lastBuild) return false;
  if (lastBuild.liveRuns?.includes(g?.flowId)) return false;
  if (lastBuild.live && lastBuild.flowId && g?.flowId === lastBuild.flowId) return false;
  const t = Date.parse(g?.createdAt ?? '');
  const cut = Date.parse(lastBuild.at ?? '');
  return Number.isFinite(t) && Number.isFinite(cut) && t < cut;
}

/**
 * Compose's vision-store gates -> inbox rows for the pending ones, keyed in the workspace `scope` (FU-2). `items` (optional)
 * names each gate's item. `lastBuild` (`lastBuildStart`) leaves out gates older than the last build (#13).
 */
export function composeGateRows(gates, { items = [], now = Date.now(), scope, lastBuild = null } = {}) {
  const titleOf = new Map((Array.isArray(items) ? items : []).map((i) => [i?.id, itemTitle(i)]));
  const itemOf = gateItemFinder(Array.isArray(items) ? items : []);
  // An old design review may be linked to one of two items with its code: then no item is named as its owner.
  const owner = (g) => (!designCode(g) || itemOf(g) ? str(titleOf.get(g.itemId)) ?? str(g.itemId) : null);
  return (Array.isArray(gates) ? gates : []).filter((g) => isPendingGate(g) && str(g.id) && !isStaleGate(g, lastBuild)).map((g) => {
    // A gate's own time is `createdAt` (server/vision-routes.js:1001, lib/vision-writer.js:350); no time, no age.
    const sinceAt = at(g.createdAt);
    const what = g.deletedItem ? (str(g.deletedItem.title) ?? 'Item') + ' (deleted)'
      : owner(g) ?? 'Gate';
    return {
      key: composeGateKey(scope, g.id),
      gateRef: composeGateRef(scope, g.id), // fix r2: the drawer and Open read the pair from here, never from the key
      kind: 'compose-gate',
      severity: 'warn',
      title: `${what}: ${str(g.stepId) ?? 'gate'} waiting`,
      detail: str(g.summary) ?? (g.fromPhase && g.toPhase ? `${g.fromPhase} → ${g.toPhase}` : null),
      since: sinceAt ? ageSince(sinceAt, now) : null,
      sinceAt,
      // A08-F3: what the gate asks, never its age or the item's title (it loads later): a change brings a dismissed row back.
      textHash: fnv1a(JSON.stringify([sinceAt, str(g.summary), str(g.fromPhase), str(g.toPhase),
        // A08-Nc: its file is no longer the one it was opened with. Only then, so an untouched gate keeps its mark.
        ...(g.artifactChange ? [g.artifactChange, g.artifactNow ?? null] : [])])),
      sourceLabel: COMPOSE_LABEL,
      action: 'gate',
      gateId: g.id,
      round: gateRound(g),
      ...(str(g.flowId) ? { flowId: g.flowId } : {}),
      ...(str(g.stepId) ? { stepId: g.stepId } : {}),
    };
  });
}

/**
 * Fix r1 (M3): one marker row per DECIDED Compose gate of a Stratum flow (`flowId`, `stepId`). `mergeGateRows` consumes the
 * markers (never shown, never counted): a Stratum row for the same run, step and round is the gate Compose already decided,
 * left in Stratum's last snapshot until its next poll. A new revision round has a new round, so it still shows.
 */
export const DECIDED_KIND = 'compose-gate-decided';
export function decidedGateMarks(gates) {
  return (Array.isArray(gates) ? gates : []).filter((g) => g && !isPendingGate(g) && str(g.flowId) && str(g.stepId)).map((g) => ({
    key: `${DECIDED_KIND}:${g.flowId}:${g.stepId}:${gateRound(g)}`, kind: DECIDED_KIND, severity: 'warn', title: 'decided',
    sourceLabel: COMPOSE_LABEL, flowId: g.flowId, stepId: g.stepId, round: gateRound(g),
  }));
}

/**
 * Fix r1 (H1, M1, M4, M7): what the drawer may do with the Compose gate `gateId` of the row's workspace `scope`.
 * `{gate, prior, actionable, why}`: actionable only when the open workspace (`workspaceId`, the one every request carries) is
 * the row's, the vision socket is connected, and the gate is pending in the store right now. `why` says in plain words why
 * not. `prior` is the last revise decision on the same item and step with its comment, for the next round.
 */
export function gateStateFor({ gates, gateId, scope, workspaceId, connected, recordsWorkspace }) {
  const list = Array.isArray(gates) ? gates : [];
  const gate = list.find((g) => g?.id === gateId) ?? null;
  // Fix r2 (H1, M7): `recordsWorkspace` is the workspace the server named for the store's records (its snapshot stamp).
  // The open workspace is the provider's id; when the provider's read failed (null), the server's stamp is the verified
  // identity instead, so one failed read no longer turns every row into "another project".
  const open = workspaceId ?? recordsWorkspace ?? null;
  let why = null;
  if (typeof scope !== 'string' || scope === '' || scope !== open) why = 'This gate belongs to another project. Switch to it to decide.';
  else if (!connected) why = 'Not connected to Compose. Decisions wait for the connection.';
  else if (recordsWorkspace !== undefined && recordsWorkspace !== scope) why = "This project's gates are still loading. Decide once they are shown.";
  else if (!gate) why = 'This gate is no longer in this project.';
  else if (gate.status === 'expired') why = 'This gate expired. It can no longer be decided.';
  else if (!isPendingGate(gate)) why = gateClosure(gate) ?? `Already decided${gate.outcome ? ` (${gate.outcome})` : ''}.`;
  // M4 (r2): a row whose records are not placed in its workspace shows neither the gate nor any prior round's context.
  const unplaced = !!why && (why.startsWith('This gate belongs') || why.startsWith("This project's gates"));
  return { gate: unplaced ? null : gate, prior: gate && !unplaced ? priorRevisionOf(list, gate) : null, actionable: !why, why };
}

// An earlier round is of the same work. A design review names its own feature in its flow, and a review with no item yet
// has nothing else: for those only the same recorded flow counts.
const sameWork = (a, b) => a.itemId === b.itemId
  && ((!!a.itemId && !(designCode(a) && designCode(b))) || (!!str(a.flowId) && a.flowId === b.flowId));

export function priorRevisionOf(gates, pending) {
  const prior = (Array.isArray(gates) ? gates : [])
    .filter((g) => g && g.id !== pending.id && g.stepId === pending.stepId && sameWork(g, pending) && g.resolvedAt
      && (g.outcome === 'revise' || g.outcome === 'revised') && g.comment)
    .sort((a, b) => Date.parse(b.resolvedAt) - Date.parse(a.resolvedAt))[0];
  const before = prior?.artifact === pending.artifact ? prior?.artifactSnapshot : null; // two files of one step are no two versions
  return prior ? { comment: prior.comment, priorSnapshot: before || null, currentSnapshot: pending.artifactSnapshot || null } : null;
}

// A run can return to the same gate after a revision. An inbox jump needs
// one current round in the connected workspace, never an array-order guess.
export function pendingFlowGate(state, workspaceId, runId, stepId) {
  if (![workspaceId, runId, stepId].every(value => str(value)?.trim()) ||
      !state?.connected || state.snapshotWorkspace !== workspaceId) return null;
  const rows = Array.isArray(state.gates) ? state.gates : [];
  const pending = rows.filter(g => g?.flowId === runId && g.stepId === stepId && isPendingGate(g));
  if (pending.length !== 1) return null;
  const gate = pending[0];
  if (!str(gate.id)?.trim() || gate.resolvedAt || rows.filter(g => g?.id === gate.id).length !== 1) return null;
  return isStaleGate(gate, scopedLastBuild(state, workspaceId)) ? null : gate;
}

const flowStep = (a, b) => `${a}\u0000${b}`;

/**
 * One row per gate: a Stratum row whose `(runId, stepId)` matches a pending Compose row's `(flowId, stepId)` is dropped,
 * and that Compose row says it is a Stratum flow gate (`stratumRunId`). Navigation separately requires one unambiguous pending round.
 * Every other row passes through untouched, in order.
 */
export function mergeGateRows(rows) {
  const all = Array.isArray(rows) ? rows : [];
  const decided = new Set(all.filter((r) => r.kind === DECIDED_KIND).map((r) => `${flowStep(r.flowId, r.stepId)}\u0000${r.round}`));
  const list = all.filter((r) => r.kind !== DECIDED_KIND
    && !(r.kind === 'stratum-gate' && decided.has(`${flowStep(r.runId, r.stepId)}\u0000${r.round ?? 0}`)));
  const stratum = new Set(list.filter((r) => r.kind === 'stratum-gate').map((r) => flowStep(r.runId, r.stepId)));
  const composed = new Set(list.filter((r) => r.kind === 'compose-gate' && r.flowId && r.stepId).map((r) => flowStep(r.flowId, r.stepId)));
  const out = [];
  for (const r of list) {
    if (r.kind === 'stratum-gate' && composed.has(flowStep(r.runId, r.stepId))) continue;
    if (r.kind === 'compose-gate' && r.flowId && stratum.has(flowStep(r.flowId, r.stepId))) {
      out.push({ ...r, stratumRunId: r.flowId, detail: r.detail ? `Stratum flow gate · ${r.detail}` : 'Stratum flow gate' });
    } else out.push(r);
  }
  return out;
}

/**
 * Publish Compose's gates for the workspace `scope`: rows when the store is connected; when it is not, or no workspace is
 * known, keep the last rows and mark the source unknown (a disconnected store's `gates` is not "no gates", and a list with
 * no workspace is nobody's answer).
 */
export function publishComposeGates(sink, { gates, connected, items, now = Date.now(), scope, lastBuild = null }) {
  if (!connected || typeof scope !== 'string' || scope === '') sink.publish(COMPOSE_SOURCE, null, { unavailable: COMPOSE_LABEL });
  else {
    const visible = composeGateRows(gates, { items, now, scope, lastBuild });
    const older = lastBuild && Array.isArray(gates) ? gates.filter(g => isStaleGate(g, lastBuild)) : [];
    // An older question is still pending. Keep it out of new alerts without
    // hiding it from Decisions or a direct request for waiting approvals.
    const earlier = older.length ? composeGateRows(older, { items, now, scope }) : [];
    sink.publish(COMPOSE_SOURCE, [...visible, ...decidedGateMarks(gates)], { scope, ...(earlier.length && { earlier }) });
  }
}

/**
 * FU-2: Compose's gate publisher over the vision store (`store`: a zustand store, `getState`/`getInitialState`/`subscribe`).
 * Full snapshots carry the workspace of the page's live channel. It can differ from the desktop project.
 *   - prefer that stamp over the fallback lookup made after opening a legacy channel;
 *   - the store's first `gates` replacement after the open is that connection's first `visionState`/`hydrate`; the list
 *     left over from the previous connection (the old project's) is never published as an answer.
 * Until both hold, and while disconnected, the source is published unknown (last rows kept). Subscribing to the store, not
 * to React renders, sees every transition in order, so a close-open-hydrate inside one render batch is not missed.
 * Returns `stop()`, which retires the source.
 */
export const RETRY_MS = [2_000, 5_000, 15_000, 30_000];
export function trackComposeGates({ store, sink, readWorkspaceId, warn = console.warn, now = () => Date.now() }) {
  let stopped = false;
  let epoch = 0; // one per socket connection
  let scope = null; // the workspace the open connection serves, once read
  let hydrated = false; // the store's gates were replaced since the connection opened
  const publish = () => {
    if (stopped) return;
    const s = store.getState();
    const workspace = s.snapshotWorkspace || scope;
    const lastBuild = scopedLastBuild(s, workspace);
    if (s.connected && hydrated && workspace) publishComposeGates(sink, { gates: s.gates, items: s.items, connected: true, scope: workspace, now: now(), lastBuild });
    else sink.publish(COMPOSE_SOURCE, null, { unavailable: COMPOSE_LABEL });
  };
  // Fix r1 (M7): a failed workspace read is retried while the socket stays open (RETRY_MS, then every last step), with ONE
  // WARNING per connection; the source stays unknown (its label shows in the tray's unknown line) until a read answers.
  let retryTimer = null;
  const opened = () => {
    const mine = ++epoch;
    scope = null;
    clearTimeout(retryTimer);
    let tries = 0;
    let warned = false;
    const read = () => {
      Promise.resolve().then(readWorkspaceId).then((id) => {
        if (stopped || mine !== epoch) return;
        if (typeof id === 'string' && id !== '') { scope = id; publish(); } else lost('the workspace read answered no id');
      }, (e) => lost(`the workspace is unreadable (${String(e?.message ?? e)})`));
    };
    const lost = (why) => {
      if (stopped || mine !== epoch) return;
      if (!warned) { warned = true; warn(`[notify] compose gates: ${why}; the source stays unknown and the read is retried while connected`); }
      retryTimer = setTimeout(read, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    };
    read();
  };
  const onChange = (s, prev) => {
    if (s.connected && !prev.connected) { hydrated = false; opened(); }
    else if (!s.connected && prev.connected) { epoch += 1; scope = null; hydrated = false; clearTimeout(retryTimer); }
    if (s.connected && s.gates !== prev.gates) hydrated = true;
    const a = scopedLastBuild(s, s.snapshotWorkspace || scope); const b = scopedLastBuild(prev, prev.snapshotWorkspace || scope);
    const buildMoved = a?.at !== b?.at || a?.live !== b?.live || a?.flowId !== b?.flowId
      || a?.liveRuns?.length !== b?.liveRuns?.length || a?.liveRuns?.some((run, i) => run !== b?.liveRuns?.[i]);
    if (s.connected !== prev.connected || s.gates !== prev.gates || s.snapshotWorkspace !== prev.snapshotWorkspace || s.items !== prev.items || buildMoved) publish();
  };
  const s0 = store.getState();
  if (s0.connected) {
    // Already open when we started: its hydrate has happened iff the gates are no longer the store's initial list.
    hydrated = typeof store.getInitialState === 'function' && s0.gates !== store.getInitialState().gates;
    opened();
  }
  publish();
  const unsubscribe = store.subscribe(onChange);
  return () => {
    stopped = true;
    epoch += 1;
    clearTimeout(retryTimer);
    unsubscribe();
    sink.retire?.(COMPOSE_SOURCE);
  };
}

/**
 * FU-2 (F3): a built Stratum whose availability check has not answered is expected but silent, so it is published unknown,
 * never left out (left out reads "All clear"). Returns the cleanup, which retires the mark.
 */
export function markStratumUnknown(sink) {
  sink.publish(STRATUM_SOURCE, null, { unavailable: STRATUM_LABEL });
  return () => sink.retire?.(STRATUM_SOURCE);
}

/** One `listGates` read published: a failed or non-list answer keeps the last rows and marks the source unknown. */
export async function pollStratumGates({ client, sink, warn = console.warn, now = () => Date.now(), isLive = () => true }) {
  let gates;
  try {
    gates = await client.listGates();
  } catch (e) {
    if (!isLive()) return;
    warn(`[notify] stratum gates unreadable: ${String(e?.message ?? e)}; last rows kept, source marked unknown`);
    sink.publish(STRATUM_SOURCE, null, { unavailable: STRATUM_LABEL });
    return;
  }
  if (!isLive()) return; // stopped while the read was in flight: the source is gone, publish nothing
  if (!Array.isArray(gates)) {
    warn('[notify] stratum gates: listGates answered a non-list; last rows kept, source marked unknown');
    sink.publish(STRATUM_SOURCE, null, { unavailable: STRATUM_LABEL });
    return;
  }
  const { rows, dropped } = stratumGateRows(gates, now());
  if (dropped) warn(`[notify] stratum gates: ${dropped} gate(s) without a run or step id left out of the inbox`);
  sink.publish(STRATUM_SOURCE, rows);
}

/**
 * The Stratum gate poller, on the notify cadence (useNotifySources.js NOTIFY_POLL_MS) and paused while the document is
 * hidden (the cadence loop's rule). Returns `stop()`, which also removes the source from the sink: a Stratum that went away
 * is no source at all, not an unknown one.
 */
export function startStratumGatePoller({ client, sink, intervalMs, warn = console.warn, doc = globalThis.document }) {
  let timer = null;
  let inflight = false;
  let stopped = false;
  const hidden = () => !!doc && doc.visibilityState === 'hidden';
  const tick = async () => {
    if (inflight || stopped) return;
    inflight = true;
    try { await pollStratumGates({ client, sink, warn, isLive: () => !stopped }); } finally { inflight = false; }
  };
  const schedule = () => {
    clearInterval(timer);
    timer = hidden() ? null : setInterval(tick, intervalMs);
  };
  const onVisibility = () => {
    if (!hidden()) tick();
    schedule();
  };
  doc?.addEventListener?.('visibilitychange', onVisibility);
  if (!hidden()) tick();
  schedule();
  return () => {
    stopped = true;
    clearInterval(timer);
    doc?.removeEventListener?.('visibilitychange', onVisibility);
    sink.publish(STRATUM_SOURCE, []);
    sink.retire?.(STRATUM_SOURCE); // gone is not "answered with no rows": releaseKeys must keep Stratum dismissals
  };
}
