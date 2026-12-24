/**
 * server/completion-projection.js — COMP-COMPLETION-GATE slice 3 (§2.3b).
 *
 * The self-verifying projection: ONE predicate that decides whether a vision
 * item may be shown as `complete`, and FOUR transports that apply it —
 *
 *   verifiedCompleteProjection({ item, featureCode, cwd, … })
 *      ├── POST /api/vision/items/:id/completion-projection   (the gate over REST)
 *      ├── applyVerifiedProjection(store, …)                    (in-process: the
 *      │       /lifecycle/complete route, the startup scanner, the reconciler)
 *      └── VisionWriter.completeItem direct mode                (no server running)
 *
 * The property that matters: the predicate carries NO authority of its own. It
 * re-reads canonical state — feature.json, and the guard ledger when a guard
 * resource exists — and refuses unless the completion is ALREADY recorded
 * there. A caller who can satisfy it could simply have read the same truth, so
 * it can be public without reopening the bypass AC-10/AC-16 close. There is no
 * token, no secret, and nothing to forge.
 *
 * Three verification tiers, stamped on the projection so a reader can never
 * mistake a weaker one for a stronger one (AC-16b):
 *
 *   'guarded'                — a guard resource exists and its state is complete
 *   'canonical-status-only'  — feature.json (or the enrolled roadmap's record) is COMPLETE, no guard resource exists
 *                              (the 230 legacy features; startup seeding)
 *   'document-derived'       — no feature.json at all; the scanner derived
 *                              completion from documents (unmanaged folders).
 *                              Display state, never a completion compose vouches for.
 *
 * Only `guard_not_found` means legacy. Any other guard outcome — timeout, spawn
 * failure, corrupt registry — fails CLOSED (§2.3b, round 5).
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import { readFeature, featuresBase } from '../lib/feature-json.js';
import { loadFeaturesDir } from '../lib/project-paths.js';
import { resolveMode } from '../lib/lifecycle-modes.js';
import { guardEnabled, currentGuardState } from '../lib/completion-gate.js';
import { resourceId } from './lifecycle-guard.js';

export const VERIFIED_BY = Object.freeze({
  GUARDED: 'guarded',
  CANONICAL: 'canonical-status-only',
  DOCUMENT: 'document-derived',
});

/**
 * The guard states that attest a completion (COMP-LIFECYCLE-BACKFILL S1-1).
 * `complete` is a walked lifecycle; `complete_backfilled` is one reconstructed
 * from evidence after the fact. Both are terminal and both verify — the state
 * itself is what tells a reader which one it was.
 */
export const GUARDED_TERMINAL_STATES = new Set(['complete', 'complete_backfilled']);

/** The mode a vision item's lifecycle runs under; build when unstated. */
export function itemMode(item) {
  return resolveMode(item?.lifecycle?.mode ?? 'build');
}

/**
 * A MANAGED build-mode feature item: it is bound to a feature code by its
 * lifecycle, that lifecycle is build mode, and the workspace has a feature.json
 * for the code. This is the exact set the general status writers refuse
 * `complete` for (AC-10, AC-16). Everything else — fix/plan items, UI-created
 * items with no lifecycle, the `compose new` kickoff item (a build-mode item
 * with no feature.json) — is not a feature completion the gate governs, and
 * keeps its existing path (§2.3d; design §1.3 "documented, not changed").
 */
export function isManagedBuildItem(item, cwd) {
  const code = item?.lifecycle?.featureCode;
  if (!code || itemMode(item) !== 'build') return false;
  // EXISTENCE, not parseability: a present-but-malformed feature.json is a
  // managed feature whose canon is broken, and the refusals must still apply
  // (Codex r1 #1 — a corrupt file must not read as "unmanaged, anything goes").
  return canonicalFile(cwd, code).exists;
}

/** feature.json for `code`: whether it exists, and its parsed content (null when unreadable). */
export function canonicalFile(cwd, code) {
  const dir = loadFeaturesDir(cwd);
  const file = path.join(featuresBase(cwd, dir), code, 'feature.json');
  const exists = existsSync(file);
  return { exists, file, feature: exists ? readFeature(cwd, code, dir) : null };
}

/**
 * The record a completion is read from. On a roadmap that owns its records (enrolled, or a portfolio) that is the
 * roadmap's own record, found by its code or by a name it had before; a feature folder left behind does not overrule it.
 * Any other code keeps its folder. `reason` is set when nothing can be trusted: fail closed, never fall back.
 * (`isManagedBuildItem` stays on the folder: a build of an enrolled roadmap says the status, it does not set it.)
 */
async function completionRecord(cwd, code) {
  if (existsSync(path.join(cwd, '.compose', 'roadmap-portfolio.json'))) {
    let data;
    try {
      data = (await import('../lib/roadmap-reader/snapshot.js')).capture(cwd).data;
    } catch (error) {
      console.warn('[completion] enrolled roadmap unreadable:', error.message);
      return { reason: `the roadmap cannot be read right now, so nothing confirms that ${code} is complete` };
    }
    const rows = [...data.features, ...(data.references ?? [])]
      .filter((row) => row.code === code || row.id === code || row.legacyId === code || row.aliases?.includes(code));
    if (rows.length > 1) return { reason: `${code} is more than one item on this roadmap, so it is not clear which one is complete` };
    if (rows[0]?.invalidRecord) return { reason: `the roadmap record of ${code} could not be read` };
    if (rows[0]) return { feature: rows[0], place: 'the roadmap record', codes: [...new Set([code, rows[0].code])] };
  }
  const canon = canonicalFile(cwd, code);
  if (canon.exists && !canon.feature) {
    // Present but unreadable: canon is BROKEN, not absent. Never downgrade to
    // the document tier; nothing can be verified against a corrupt file.
    return { reason: `feature.json for ${code} exists but could not be parsed — refusing to project a completion against broken canon` };
  }
  return { feature: canon.feature, place: 'feature.json', codes: [code] };
}

/**
 * Decide whether `item` may be projected as complete for `featureCode`.
 *
 * @param {object}  a
 * @param {object}  a.item                the vision item (any transport's copy)
 * @param {string}  a.featureCode
 * @param {string}  a.cwd                 workspace root (feature.json, capabilities, resourceId)
 * @param {boolean} [a.consultGuard=true] read the guard ledger (async subprocess). The
 *                                        synchronous startup path passes false (§2.3b).
 * @param {boolean} [a.allowDocumentDerived=false] scanner only: accept a folder with no
 *                                        feature.json as the weakest tier
 * @returns {Promise<{ok:boolean, verified_by?:string, reasons:string[], guardState?:string|null}>}
 */
export async function verifiedCompleteProjection({
  item, featureCode, cwd, consultGuard = true, allowDocumentDerived = false,
  guardEnabledOverride = undefined,
}) {
  const reasons = [];
  if (!item) return { ok: false, reasons: ['vision item not found'] };
  if (!featureCode) return { ok: false, reasons: ['featureCode is required'] };
  if (!cwd) return { ok: false, reasons: ['cwd is required'] };

  // 3. the item is bound to this feature. An unbound item (no lifecycle) may be
  //    projected only when its id or featureCode field names the code — the
  //    same match `findFeatureItem` uses — so the scanner's freshly created
  //    items and legacy UI items are reachable, but a lifecycle bound to a
  //    DIFFERENT code is never overwritten.
  const bound = item.lifecycle?.featureCode;
  if (bound && bound !== featureCode) {
    return { ok: false, reasons: [`item ${item.id} is bound to ${bound}, not ${featureCode}`] };
  }
  if (!bound && item.id !== featureCode && item.featureCode !== featureCode && item.title !== featureCode) {
    return { ok: false, reasons: [`item ${item.id} is not bound to ${featureCode}`] };
  }

  // 1. canonical status
  const { feature, place, codes, reason } = await completionRecord(cwd, featureCode);
  if (reason) return { ok: false, reasons: [reason] };
  if (!feature) {
    if (allowDocumentDerived) {
      return { ok: true, verified_by: VERIFIED_BY.DOCUMENT, reasons: [] };
    }
    return { ok: false, reasons: [`no feature.json for ${featureCode} — nothing canonical records a completion`] };
  }
  if (feature.status !== 'COMPLETE') {
    reasons.push(`${place} for ${featureCode} reads ${feature.status ?? '(no status)'}, not COMPLETE`);
    return { ok: false, reasons };
  }

  // 2. the guard, only if a resource exists — and only when the workspace has
  //    the guard enabled; with it off no resource can have been created by
  //    compose and there is no stratum to ask.
  // COMP-LIFECYCLE-BACKFILL §5.10a/R3-7: `guardEnabledOverride` is an
  // OPERATION-level override of a WORKSPACE-level config read. The config
  // answers "is the guard on in this workspace now"; a resumed completion needs
  // "was the guard on for THIS operation" — the flag it persisted. Read with
  // `??`, never `||`: a persisted `false` must not fall through to live config.
  const guardOn = guardEnabledOverride ?? guardEnabled(cwd);
  if (!consultGuard || !guardOn) {
    return { ok: true, verified_by: VERIFIED_BY.CANONICAL, reasons: [], guardState: null };
  }
  // A record found by an earlier name may have its guard under either name: both have to agree.
  const states = [];
  for (const code of codes) states.push(await currentGuardState(resourceId(code, cwd, itemMode(item))));
  const known = states.filter((s) => s.error || s.state !== null);
  const g = known.find((s) => s.error || !GUARDED_TERMINAL_STATES.has(s.state)) ?? known[0] ?? { state: null };
  if (g.error) {
    // Fail closed. An unreachable guard is not a legacy feature.
    return {
      ok: false,
      reasons: [`guard state for ${featureCode} could not be read (${g.error.code || g.error.error_type || 'error'}: ${g.error.message || ''}) — refusing rather than downgrading the verification tier`],
      guardState: null,
    };
  }
  if (g.state === null) {
    return { ok: true, verified_by: VERIFIED_BY.CANONICAL, reasons: [], guardState: null };
  }
  // COMP-LIFECYCLE-BACKFILL: both terminals verify a completion. `complete` is a
  // walked lifecycle; `complete_backfilled` is one reconstructed from evidence.
  // The state itself is the provenance signal (Decision 11), so the stamp keeps
  // the ACTUAL state rather than flattening the two.
  if (!GUARDED_TERMINAL_STATES.has(g.state)) {
    return { ok: false, reasons: [`guard for ${featureCode} is in state "${g.state}", not a completion terminal`], guardState: g.state };
  }
  return { ok: true, verified_by: VERIFIED_BY.GUARDED, reasons: [], guardState: g.state };
}

/**
 * The projection record written next to `status: 'complete'`.
 * @param {{ok:true, verified_by:string}} verdict
 * @param {{commitSha?:string, ledgerRef?:string, source?:string}} [evidence]
 */
export function projectionStamp(verdict, evidence = {}) {
  return {
    verified_by: verdict.verified_by,
    at: new Date().toISOString(),
    ...(evidence.commitSha ? { commit_sha: evidence.commitSha } : {}),
    ...(evidence.ledgerRef ? { ledger_ref: evidence.ledgerRef } : {}),
    ...(evidence.source ? { source: evidence.source } : {}),
  };
}

/**
 * In-process transport: verify, then write to the live VisionStore.
 * Used by the /lifecycle/complete route, the reconciler, and the startup
 * scanner (the latter with `consultGuard:false, allowDocumentDerived:true`).
 *
 * @returns {Promise<{ok:boolean, verified_by?:string, reasons:string[], item?:object}>}
 */
export async function applyVerifiedProjection(store, {
  itemId, featureCode, cwd, consultGuard = true, allowDocumentDerived = false, evidence = {},
  guardEnabledOverride = undefined,
}) {
  const item = store.items.get(itemId);
  const v = await verifiedCompleteProjection({
    item, featureCode, cwd, consultGuard, allowDocumentDerived, guardEnabledOverride,
  });
  if (!v.ok) return v;
  // A projection that only reached memory is not a projection: it vanishes on
  // restart with no partial result and no recovery identity (Codex r1 #2).
  // The store undoes a change it cannot save; report that failure.
  try {
    const updated = store.updateItem(itemId, { status: 'complete', completion_projection: projectionStamp(v, evidence) });
    return { ok: true, verified_by: v.verified_by, reasons: [], item: updated };
  } catch (err) {
    if (err.code !== 'VisionStateNotSaved') throw err;
    return { ok: false, code: err.code, reasons: [`vision-state could not be persisted for ${itemId} — projection rolled back`] };
  }
}

/** True when `p` is inside the workspace's features dir (used by the allowlist test's docs). */
export function isFeatureJsonPath(cwd, p) {
  const base = path.resolve(cwd, loadFeaturesDir(cwd));
  return path.resolve(p).startsWith(base) && existsSync(p);
}
