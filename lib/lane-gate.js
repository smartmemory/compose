// lib/lane-gate.js
//
// COMP-TRIAGE-5 — E3 (Estimate → Execute → Expand) front-of-pipeline scope
// estimation + verification-gated escalation. Two entry points, extracted from
// build.js runBuild/executeShipStep so they are unit-testable in isolation:
//
//   applyFrontTriage()  — E3 "Estimate": derive the lane from the RAW REQUEST
//                         before any design/plan/blueprint doc is read, and
//                         persist validated feature fields (closing the
//                         complexity: String(tier) bypass at build.js:997/1006).
//
//   maybeEscalateLane() — E3 "Expand": on a failed ship-time test gate, escalate
//                         the lane so the NEXT build runs wider — persist the
//                         escalated lane + a widened profile + a bounded counter
//                         and drop a resume checkpoint. STOP → human handoff.
//                         Re-entry is via re-invocation reading the escalated
//                         lane, NOT inline runBuild surgery.

import { mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  estimateScope,
  tierToComplexity,
  floorProfileToLane,
  floorProfileToStoredRequirements,
  runTriage,
  tierToLane,
  narrowerLane,
} from './triage.js';
import { validateFeatureFields } from './feature-writer.js';
import { typedRow } from './typed-row.js';
import { escalate } from './escalation.js';
import { replaceFile } from './replace-file.js';

// Docs that make a doc-reading refinement meaningful. Absent all three, runTriage
// would see zero files and return tier 0 ('trivial') — which is "no signal", not
// "confirmed simple", and must NOT be allowed to narrow away the front safety clamp.
const REFINEMENT_DOCS = ['design.md', 'plan.md', 'blueprint.md'];

/**
 * E3 Estimate. Runs before spec load. Derives {tier, profile, lane} from the raw
 * request (doc-free) and persists validated fields through the shared validator
 * (so the tier can no longer be stringified into `complexity`). Returns the
 * values runBuild needs to toggle skip_if.
 *
 * @param {object} a
 * @param {string} a.featureCode
 * @param {string} [a.request]        raw task text (opts.description); falls back to the code
 * @param {object} a.provider         build provider (getFeature/createFeature/putFeature)
 * @param {object|null} a.cachedFeature  already-fetched feature.json, or null
 * @returns {Promise<{buildProfile:object, tier:number, lane:string, tierLabel:string, rationale:string, cachedFeature:object}>}
 */
export async function applyFrontTriage({ featureCode, request, provider, cachedFeature, cwd, featuresDir }) {
  const row = cachedFeature || !cwd ? null : typedRow(cwd, featureCode);
  const { req, fields } = await estimateFront({ featureCode, request, cachedFeature: cachedFeature ?? row, cwd, featuresDir });
  const updated = cachedFeature
    ? await provider.putFeature(featureCode, { ...cachedFeature, ...fields })
    : await provider.createFeature(featureCode, { code: featureCode, description: req, ...row, status: 'PLANNED', ...fields });
  return {
    buildProfile: fields.profile,
    tier: fields.triageTier,
    lane: fields.lane,
    confidence: fields.triageConfidence,
    tierLabel: fields.complexity,
    rationale: fields.triageRationale,
    cachedFeature: updated,
  };
}

/** The estimate alone: the fields `applyFrontTriage` stores. Writes nothing, so a preview can ask for it too. */
export async function estimateFront({ featureCode, request, cachedFeature, cwd, featuresDir }) {
  // The CLI build path does not thread a description into opts, so fall back to
  // the feature's own persisted description before the (signal-free) code string —
  // otherwise every CLI build would classify the code and land low-confidence.
  const req = request ?? cachedFeature?.description ?? featureCode;
  const front = estimateScope(req);
  let tier = front.tier;
  let lane = front.lane;
  let buildProfile = front.profile;
  let estimateSource = 'front';
  let rationale = front.rationale;

  // E3 refinement (narrow-only): once design/plan/blueprint docs exist, a
  // doc-reading pass may CONFIRM a smaller scope than the raw request implied —
  // but it may only narrow the front lane, never widen it (widening is the
  // escalation path's job). Gated on doc existence so a doc-less tier-0 read
  // cannot undo the front safety clamp.
  if (cwd && featuresDir) {
    const dir = resolve(cwd, featuresDir, featureCode);
    const hasDocs = REFINEMENT_DOCS.some((f) => existsSync(join(dir, f)));
    if (hasDocs) {
      try {
        const refined = await runTriage(featureCode, { cwd, featuresDir });
        const narrowed = narrowerLane(lane, tierToLane(refined.tier));
        if (narrowed !== lane) {
          lane = narrowed;
          tier = refined.tier;
          buildProfile = floorProfileToLane(refined.profile, narrowed);
          estimateSource = 'refined';
          rationale = refined.rationale;
        }
      } catch {
        /* triage read failed — keep the front estimate */
      }
    }
  }

  // This is the final effective-profile seam immediately before persistence.
  // Triage may raise a requirement from repo signals, but it may not lower an
  // existing feature requirement unless a human recorded a separate override.
  const policy = floorProfileToStoredRequirements(
    buildProfile,
    cachedFeature?.profile,
    cachedFeature?.profileOverrides,
    rationale,
  );
  buildProfile = policy.profile;
  rationale = policy.rationale;

  const fields = {
    complexity: tierToComplexity(tier),
    triageTier: tier,
    lane,
    estimateSource,
    triageConfidence: front.confidence,
    profile: buildProfile,
    triageRationale: rationale,
    triageTimestamp: new Date().toISOString(),
  };
  // Throws on any invalid field — this is the guard the raw provider write bypassed.
  validateFeatureFields(fields);

  return { req, fields };
}

/**
 * E3 Expand. On a failed ship-time test gate, escalate the lane so the next build
 * runs wider. Bounded via escalationCount; on STOP or exhausted ladder, writes a
 * checkpoint and hands off to a human. Best-effort — the caller never blocks ship
 * on this. Only acts on features that went through front triage (have a `lane`).
 *
 * @param {object} a
 * @param {string} a.featureCode
 * @param {object} a.provider        build provider
 * @param {string} [a.featureDir]    dir to write the escalation checkpoint into
 * @param {string|null} [a.currentPhase]  optional live phase (unused for reEntry today; see escalation.js)
 * @returns {Promise<{action:'none'|'escalate'|'stop', [from]:string, [to]:string, [reEntryPhase]:string, [escalationCount]:number}>}
 */
export async function maybeEscalateLane({ featureCode, provider, featureDir, currentPhase = null }) {
  const feature = await provider.getFeature(featureCode);
  // Only features that went through the front seam carry a lane — never escalate
  // a feature that never opted into lane-based execution.
  if (!feature?.lane) return { action: 'none' };

  const lane = feature.lane;
  const escalationCount = feature.escalationCount ?? 0;
  const decision = escalate({ gate: 'test', passed: false }, lane, escalationCount, currentPhase);

  if (decision === 'STOP') {
    writeCheckpoint(featureDir, { featureCode, lane, decision: 'STOP', reEntryPhase: null, escalationCount });
    return { action: 'stop', lane, escalationCount };
  }
  if (!decision) return { action: 'none' };

  // Widen the profile to match the ESCALATED lane (not always full) so lane and
  // profile stay consistent and each rung actually adds phases.
  const widenedProfile = floorProfileToLane(feature.profile ?? {}, decision.nextLane);
  validateFeatureFields({ lane: decision.nextLane, estimateSource: 'escalated' });
  // Write the checkpoint BEFORE stamping triageTimestamp so the checkpoint file's
  // mtime is older than the stamp — otherwise isTriageStale would treat the just-
  // escalated feature as stale on the next build and overwrite the escalation.
  writeCheckpoint(featureDir, {
    featureCode,
    lane: decision.nextLane,
    decision: 'escalate',
    reEntryPhase: decision.reEntryPhase,
    escalationCount: escalationCount + 1,
  });
  await provider.putFeature(featureCode, {
    ...feature,
    lane: decision.nextLane,
    estimateSource: 'escalated',
    escalationCount: escalationCount + 1,
    profile: widenedProfile,
    triageTimestamp: new Date().toISOString(),
  });
  return {
    action: 'escalate',
    from: lane,
    to: decision.nextLane,
    reEntryPhase: decision.reEntryPhase,
    escalationCount: escalationCount + 1,
  };
}

function writeCheckpoint(featureDir, { featureCode, lane, decision, reEntryPhase, escalationCount }) {
  if (!featureDir) return;
  try {
    mkdirSync(featureDir, { recursive: true });
    const lines = [
      `# COMP-TRIAGE-5 Escalation Checkpoint — ${featureCode}`,
      '',
      `- Decision: ${decision}`,
      `- Lane: ${lane}`,
      reEntryPhase ? `- Re-enter at phase: ${reEntryPhase}` : '- Re-enter: n/a (STOP — human handoff)',
      `- Escalation count: ${escalationCount}`,
      '- Trigger: ship-time test gate failed (E3 Expand)',
      '',
      decision === 'STOP'
        ? 'Escalation bound reached. A human should investigate before re-running.'
        : `Re-run \`compose build ${featureCode}\` — it reads the escalated lane and runs the heavier phases.`,
      '',
    ];
    replaceFile(join(featureDir, 'escalation-checkpoint.md'), lines.join('\n'), { flush: true });
  } catch {
    /* best-effort — a checkpoint failure must never break the build */
  }
}
