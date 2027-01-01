import { assertLegacyWriter, preserveRoadmap } from './roadmap-reader/legacy-access.js';
export { assertLegacyWriter };
/**
 * feature-writer.js — typed writers for ROADMAP / feature.json mutations.
 *
 * First sub-ticket of COMP-MCP-FEATURE-MGMT (COMP-MCP-ROADMAP-WRITER).
 *
 * Three operations:
 *   addRoadmapEntry(cwd, args)  — register a new feature, regenerate ROADMAP
 *   setFeatureStatus(cwd, args) — flip status with transition policy enforcement
 *   roadmapDiff(cwd, args)      — read the audit log for a window
 *
 * All writes go through feature.json (canonical) + writeRoadmap()
 * (regenerates ROADMAP.md). Mutations append to the feature-events.jsonl
 * audit log. Idempotency keys protect against retries.
 *
 * No HTTP, no transport awareness — pure data + IO so the same writers can
 * be called from MCP tools, the CLI, or future REST routes.
 */

import { existsSync, realpathSync, statSync } from 'fs';
import { resolve, normalize, sep, basename, dirname, join } from 'path';

import { readEvents } from './feature-events.js';
import { allLevelled } from './feature-json.js';
import { checkOrInsert } from './idempotency.js';
import { loadFeaturesDir, resolveRoadmapPath } from './project-paths.js';
import { replaceRoadmap } from './replace-file.js';
import { withStatusLock } from './status-lock.js';
import { assertRecordsReadable } from './roadmap-gen.js';
import { hasWrittenPlace, writtenEntries } from './roadmap-written.js';
import { checkRoundtrip } from './roadmap-roundtrip.js';
import { textError } from './roadmap-residue.js';
import { fenceReader } from './roadmap-fence.js';
import { parseRoadmap, splitRoadmapCells } from './roadmap-parser.js';
import { isNarrativeOwned, narrativeOwnedMessage } from './roadmap-config.js';
import { knownFeatureCodes, FeatureWriteValidationError } from './feature-write-guard.js';
import { ARTIFACT_TYPES } from './artifact-types.js';
import { localDay } from './local-day.js';
import { refuseKillBesideBuild } from './kill-beside-build.js';

// providerFor is imported lazily (inside each function) to break the
// module-load-time cycle: factory.js → local-provider.js → feature-writer.js.
// Dynamic import resolves at call time, after all modules have loaded.
export async function getProvider(cwd) {
  const { providerFor } = await import('./tracker/factory.js');
  return providerFor(cwd);
}

// ---------------------------------------------------------------------------
// Status / transition policy
// ---------------------------------------------------------------------------

const STATUSES = new Set([
  'PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE',
  'BLOCKED', 'KILLED', 'PARKED', 'SUPERSEDED',
]);

// COMPLETE -> SUPERSEDED is force-only (per design Decision 6); not in the
// normal transitions list. Force flag bypasses the policy and is recorded in
// audit.
const TRANSITIONS = {
  PLANNED:     ['IN_PROGRESS', 'KILLED', 'PARKED'],
  IN_PROGRESS: ['PARTIAL', 'COMPLETE', 'BLOCKED', 'KILLED', 'PARKED'],
  PARTIAL:     ['IN_PROGRESS', 'COMPLETE', 'KILLED'],
  COMPLETE:    [],
  BLOCKED:     ['PLANNED', 'IN_PROGRESS', 'KILLED', 'PARKED'],
  PARKED:      ['PLANNED', 'KILLED'],
  KILLED:      [],
  SUPERSEDED:  [],
};

const COMPLEXITIES = new Set(['S', 'M', 'L', 'XL']);

// COMP-ROADMAP-PLAN: `impact` carries the ideabox/plan estimate vocab onto the
// produced feature.json. Same vocab the ideabox uses (low|medium|high).
const IMPACTS = new Set(['low', 'medium', 'high']);

// COMP-TRIAGE-5: front-of-pipeline scope-estimation vocab. `lane` drives which
// phases get skipped; `estimateSource` records whether the lane came from the
// front estimator, the doc-reading refinement, or an escalation bump.
const LANES = new Set(['trivial', 'standard', 'complex']);
const ESTIMATE_SOURCES = new Set(['front', 'refined', 'escalated']);
const TRIAGE_CONFIDENCES = new Set(['high', 'medium', 'low']);
// COMP-DOGFOOD-ESTIMATES-1: exactly estimate.py CLASSES (ops test pins both to contracts/feature-json.schema.json).
const WORK_CLASSES = new Set(['code', 'plan/doc', 'fix', 'review', 'merge']);

// ---------------------------------------------------------------------------
// validateFeatureFields — shared field-shape guard
// ---------------------------------------------------------------------------

/**
 * Validate the subset of feature.json fields that carry a fixed vocabulary or
 * range. Called from both addRoadmapEntry (below) and the build write path
 * (lib/build.js) so neither can bypass the guard the way the old inline
 * `COMPLEXITIES.has` check — scoped only to addRoadmapEntry — allowed
 * `complexity: String(triageResult.tier)` (e.g. "0".."4") to reach disk via a
 * raw provider write.
 *
 * Every field is optional; only fields present on `fields` are checked.
 * Throws a plain Error (matching addRoadmapEntry's existing signaling) on the
 * first violation found.
 *
 * @param {object} fields
 * @param {string} [fields.complexity]     one of S|M|L|XL
 * @param {number} [fields.triageTier]     integer 0-4
 * @param {string} [fields.lane]           one of trivial|standard|complex
 * @param {string} [fields.estimateSource] one of front|refined|escalated
 * @param {string} [fields.triageConfidence] one of high|medium|low
 * @param {string} [fields.class]          COMP-DOGFOOD-ESTIMATES-1: one of WORK_CLASSES
 */
export function validateFeatureFields(fields) {
  if (fields.complexity !== undefined && !COMPLEXITIES.has(fields.complexity)) {
    throw new Error(`feature-writer: invalid complexity "${fields.complexity}"`);
  }
  if (fields.triageTier !== undefined &&
      (!Number.isInteger(fields.triageTier) || fields.triageTier < 0 || fields.triageTier > 4)) {
    throw new Error(`feature-writer: invalid triageTier "${fields.triageTier}" — must be an integer 0-4`);
  }
  if (fields.lane !== undefined && !LANES.has(fields.lane)) {
    throw new Error(`feature-writer: invalid lane "${fields.lane}" — must be one of ${[...LANES].join(', ')}`);
  }
  if (fields.estimateSource !== undefined && !ESTIMATE_SOURCES.has(fields.estimateSource)) {
    throw new Error(
      `feature-writer: invalid estimateSource "${fields.estimateSource}" — must be one of ${[...ESTIMATE_SOURCES].join(', ')}`
    );
  }
  if (fields.triageConfidence !== undefined && !TRIAGE_CONFIDENCES.has(fields.triageConfidence)) {
    throw new Error(
      `feature-writer: invalid triageConfidence "${fields.triageConfidence}" — must be one of ${[...TRIAGE_CONFIDENCES].join(', ')}`
    );
  }
  if (fields.class !== undefined && !WORK_CLASSES.has(fields.class)) {
    throw new Error(`feature-writer: invalid class "${fields.class}" — must be one of ${[...WORK_CLASSES].join(', ')}`);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { FEATURE_CODE_RE_STRICT as FEATURE_CODE_RE } from './feature-code.js';
import { readDocument } from './key-files.js';

function validateCode(code) {
  if (typeof code !== 'string' || !FEATURE_CODE_RE.test(code)) {
    throw new Error(`feature-writer: invalid feature code "${code}" — must match ${FEATURE_CODE_RE}`);
  }
}

// AUDIT-19: a writer result must never carry the full regenerated ROADMAP.
// roundtripGuard now returns only small diagnostic fields, but a persistent
// idempotency-cache entry written before that change can still hold
// roundtrip.canonical (the entire markdown), so re-sanitize on the way out —
// covering both the fresh and cache-hit paths, and any future roundtrip writer.
// No-op for results that don't carry roundtrip.canonical.
function sanitizeWriterResult(result) {
  if (result && result.roundtrip && typeof result.roundtrip === 'object' && 'canonical' in result.roundtrip) {
    const { canonical, ...safe } = result.roundtrip;
    return { ...result, roundtrip: safe };
  }
  return result;
}

function maybeIdempotent(args, fn) {
  if (args.idempotency_key) {
    return checkOrInsert(args.cwd, args.idempotency_key, fn).then(({ result }) => sanitizeWriterResult(result));
  }
  return Promise.resolve().then(fn).then(sanitizeWriterResult);
}

// ---------------------------------------------------------------------------
// addRoadmapEntry
// ---------------------------------------------------------------------------

/**
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.code
 * @param {string} args.description
 * @param {string} args.phase
 * @param {string} [args.complexity]
 * @param {string} [args.status]
 * @param {number} [args.position]
 * @param {string} [args.parent]
 * @param {string[]} [args.tags]
 * @param {object} [args.profile]          COMP-ROADMAP-PLAN: triage build profile
 * @param {string} [args.triageTimestamp]  COMP-ROADMAP-PLAN: triage cache stamp
 * @param {string} [args.plannedBy]        COMP-ROADMAP-PLAN: originating plan session
 * @param {string} [args.impact]           COMP-ROADMAP-PLAN: low | medium | high
 * @param {string} [args.lane]             COMP-TRIAGE-5: trivial | standard | complex
 * @param {number} [args.triageTier]       COMP-TRIAGE-5: integer 0-4
 * @param {string} [args.estimateSource]   COMP-TRIAGE-5: front | refined | escalated
 * @param {string} [args.triageConfidence] COMP-TRIAGE-6: high | medium | low
 * @param {string} [args.class]            COMP-DOGFOOD-ESTIMATES-1: code | plan/doc | fix | review | merge
 * @param {boolean} [args.force]
 * @param {string} [args.idempotency_key]
 */
export async function addRoadmapEntry(cwd, args) {
  assertLegacyWriter(cwd, args.code);
  // Narrative-owned workspaces have a hand-authored ROADMAP.md and no typed
  // tracker provider — refuse before writing any feature.json (#39).
  if (isNarrativeOwned(cwd)) {
    throw Object.assign(new Error(narrativeOwnedMessage(cwd)), { code: 'ROADMAP_HAND_WRITTEN' });
  }
  validateCode(args.code);
  if (!args.description) throw new Error('feature-writer: description is required');
  if (!args.phase) throw new Error('feature-writer: phase is required');
  // COMP-TRIAGE-5: complexity/triageTier/lane/estimateSource shape validation
  // lives in the shared validateFeatureFields guard so the build write path
  // (lib/build.js) can call the same check and can't bypass it the way the
  // old inline `COMPLEXITIES.has` (scoped only to this function) allowed.
  validateFeatureFields(args);
  const status = args.status ?? 'PLANNED';
  if (!STATUSES.has(status)) {
    throw new Error(`feature-writer: invalid status "${status}"`);
  }
  // COMP-COMPLETION-GATE: a feature cannot be BORN complete. This closed the
  // single worst bypass found in the coverage audit — `compose roadmap add
  // --status COMPLETE` (and proposeFollowup, which forwards caller status here)
  // minted an already-finished feature in one command: no evidence, no
  // lifecycle, no ledger entry, nothing to audit. Completion is a transition
  // with evidence, never an initial condition.
  //
  // MIGRATION EXEMPTION. A migration is not minting a completion — it is
  // transcribing one that already happened, from a ROADMAP row or an older
  // layout into feature.json. Refusing those would make the migration tools
  // unable to represent history that predates the gate. The exemption is
  // explicit (callers pass a reason), narrow (creation only), and logged, so an
  // exempt write is visible rather than silent. It is NOT a general escape
  // hatch: ordinary callers have no reason to pass it, and `compose roadmap add`
  // does not.
  if (status === 'COMPLETE') {
    if (!args._migration?.reason) {
      const e = new Error(
        'feature-writer: cannot create a feature with status COMPLETE. A completion must be ' +
        'recorded through the completion gate (record_completion / `compose record-completion`), ' +
        'which verifies the commit and test evidence and writes a guarded ledger entry. ' +
        'Create the feature first, then complete it.',
      );
      e.code = 'COMPLETE_ON_CREATE_REFUSED';
      throw e;
    }
    // eslint-disable-next-line no-console
    console.warn(
      `[feature-writer] migration exemption: creating "${args.code}" as COMPLETE ` +
      `without a completion record — ${args._migration.reason}`,
    );
  }
  // COMP-ROADMAP-PLAN: minimal type validation for the plan-handshake fields.
  if (args.profile !== undefined &&
      (typeof args.profile !== 'object' || args.profile === null || Array.isArray(args.profile))) {
    throw new Error('feature-writer: invalid profile (must be an object)');
  }
  if (args.triageTimestamp !== undefined && typeof args.triageTimestamp !== 'string') {
    throw new Error('feature-writer: invalid triageTimestamp (must be a string)');
  }
  if (args.plannedBy !== undefined && typeof args.plannedBy !== 'string') {
    throw new Error('feature-writer: invalid plannedBy (must be a string)');
  }
  if (args.impact !== undefined && !IMPACTS.has(args.impact)) {
    throw new Error(`feature-writer: invalid impact "${args.impact}"`);
  }

  return maybeIdempotent({ ...args, cwd }, () => withStatusLock(cwd, async () => {
    const provider = await getProvider(cwd);

    const existing = await provider.getFeature(args.code);
    // An earlier try saved the feature and could not write ROADMAP.md. The same request again finishes it.
    const begun = existing && isLocalProvider(provider) && !hasRow(cwd, args.code, existing)
      && existing.description === args.description && (existing.level || existing.phase === args.phase) && existing.parent === args.parent;
    if (existing && !begun) {
      throw Object.assign(new Error(`feature-writer: feature "${args.code}" already exists`), { code: 'FEATURE_EXISTS' });
    }

    const today = localDay();
    let feature = {
      code: args.code,
      description: args.description,
      status,
      phase: args.phase,
      created: today,
      updated: today,
    };
    if (args.complexity) feature.complexity = args.complexity;
    feature.position = args.position !== undefined
      ? args.position
      : await nextPositionInPhase(provider, args.phase);
    if (args.parent) feature.parent = args.parent;
    if (args.tags && args.tags.length) feature.tags = args.tags;
    if (args.promoted_from !== undefined) feature.promoted_from = args.promoted_from;
    // COMP-ROADMAP-PLAN: plan-handshake fields (provider-backed via createFeature
    // below — one write that also regenerates ROADMAP). Triage reads
    // profile + triageTimestamp to no-op re-triage on a plan-produced feature;
    // plannedBy lets `build` ratify (not rewrite) the plan-authored design.
    if (args.profile !== undefined) feature.profile = args.profile;
    if (args.triageTimestamp !== undefined) feature.triageTimestamp = args.triageTimestamp;
    if (args.plannedBy !== undefined) feature.plannedBy = args.plannedBy;
    if (args.impact !== undefined) feature.impact = args.impact;
    // COMP-TRIAGE-5: front-of-pipeline scope-estimation fields.
    if (args.lane !== undefined) feature.lane = args.lane;
    if (args.triageTier !== undefined) feature.triageTier = args.triageTier;
    if (args.estimateSource !== undefined) feature.estimateSource = args.estimateSource;
    if (args.triageConfidence !== undefined) feature.triageConfidence = args.triageConfidence;
    if (args.class !== undefined) feature.class = args.class;
    // A record with a level has no phase. The phase somebody typed stays as a tag.
    if (isLocalProvider(provider) && allLevelled(cwd, loadFeaturesDir(cwd))) {
      const { phase, ...rest } = feature;
      const tags = [...new Set([...(rest.tags ?? []), ...(phase === 'Backlog' ? [] : [phase])])];
      feature = { ...rest, level: 'feature', links: [], ...(tags.length && { tags }) };
    }
    if (begun) feature = existing;

    let roundtrip = null;
    if (isLocalProvider(provider)) assertRecordsReadable(cwd);
    await assertNoRowDrift(cwd, provider, { force: args.force, label: 'add_roadmap_entry' });
    if (isLocalProvider(provider)) {
      roundtrip = await roundtripGuard(cwd, provider,
        (feats) => (begun ? feats : [...feats, feature]),
        { force: args.force, label: 'add_roadmap_entry' });
    }

    // Use createFeature (not putFeature) for the initial write of a brand-new
    // feature: the not-found check above has already confirmed it doesn't exist,
    // and createFeature carries the correct semantics for remote providers
    // (e.g. GitHubProvider creates a new issue rather than patching an existing one).
    if (!begun) await provider.createFeature(args.code, feature);
    let roadmapPath;
    try {
      roadmapPath = await provider.renderRoadmap();
    } catch (err) {
      throw partialWriteError(
        `add_roadmap_entry: feature.json for "${args.code}" was written, but ${roadmapKept(err)} Review the saved edit first. Then run \`compose roadmap generate\` to bring it up to date.`,
        err,
      );
    }

    await safeAppendEvent(cwd, {
      tool: 'add_roadmap_entry',
      code: args.code,
      to: feature.status,
      phase: args.phase,
      idempotency_key: args.idempotency_key,
    });

    return {
      code: args.code,
      phase: args.phase,
      position: feature.position,
      roadmap_path: roadmapPath,
      roundtrip,
    };
  }));
}

// Default position for a new feature: max existing position in the same
// phase, plus 1. Falls back to 1 when the phase is empty.
async function nextPositionInPhase(provider, phase) {
  const all = await provider.listFeatures();
  const peers = all.filter(f => f.phase === phase);
  if (peers.length === 0) return 1;
  const maxPos = peers.reduce((m, f) => {
    const p = typeof f.position === 'number' ? f.position : 0;
    return p > m ? p : m;
  }, 0);
  return maxPos + 1;
}

// Wrap a mid-flight failure (feature.json committed, ROADMAP.md regen
// failed) in a typed envelope so MCP callers can distinguish committed vs
// uncommitted state. The wrapper at server/compose-mcp.js serializes
// err.cause as `Caused by [CODE]: message`, so the underlying writeRoadmap
// error stays observable across the MCP boundary.
const roadmapKept = (err) =>
  (err.code === 'ROADMAP_NOT_REPLACED' ? err.message : `ROADMAP.md was not changed: roadmap regeneration failed (${err.message})`) +
  '. Its old text stands. Fix that first.';
function partialWriteError(message, cause) {
  const err = new Error(message);
  err.code = 'ROADMAP_PARTIAL_WRITE';
  if (cause) err.cause = cause;
  return err;
}

// Local-provider discriminator. LocalFileProvider.name() returns 'local';
// GitHubProvider.name() returns 'github' (see lib/tracker/*-provider.js). The
// factory returns the bare local instance for the local case and a Proxy
// wrapping GitHubProvider otherwise — name() resolves correctly through both.
// Test mock providers that don't model the local file tracker won't report
// 'local', so the guard is correctly skipped for them.
export function isLocalProvider(provider) {
  return typeof provider?.name === 'function' && provider.name() === 'local';
}

// Read ROADMAP.md as a regen base only if it's a readable regular file.
// Anything else (absent, directory, unreadable) yields '' so the guard stays a
// pure pre-check and leaves any real write-path I/O fault to renderRoadmap.
function readRoadmapBase(roadmapPath) {
  try {
    if (!existsSync(roadmapPath) || !statSync(roadmapPath).isFile()) return '';
    return readDocument(roadmapPath);
  } catch {
    return '';
  }
}

function hasRow(cwd, code, record) {
  const text = readRoadmapBase(resolveRoadmapPath(cwd));
  return parseRoadmap(text).some(row => row.code === code) || (record && hasWrittenPlace(record, writtenEntries(text)));
}

/**
 * Give a saved feature its row in ROADMAP.md when it has none. The feature stays saved whatever happens here.
 * @returns {Promise<Error|null>} why the row is still missing
 */
export async function addMissingRow(cwd, code) {
  try {
    return await withStatusLock(cwd, async () => {
      const provider = await getProvider(cwd);
      if (!isLocalProvider(provider) || isNarrativeOwned(cwd) || hasRow(cwd, code, await provider.getFeature(code))) return null;
      await assertNoRowDrift(cwd, provider, { label: 'add_missing_row' });
      await roundtripGuard(cwd, provider, (feats) => feats, { label: 'add_missing_row' });
      await provider.renderRoadmap();
      return null;
    });
  } catch (err) {
    console.warn(`[feature-writer] "${code}" is saved but has no row in ROADMAP.md: ${err.message}`);
    return err;
  }
}

// COMP-ROADMAP-WRITER-DRIFT-1: a writer that regenerates ROADMAP.md from the
// feature files rewrites every row. A row that was hand-edited while its
// feature.json was left behind (status flipped, sentence added) would be
// silently reverted by an unrelated add. Refuse and name the rows instead;
// the fix is to bring the feature file in line with the right side, or
// pass force: true to accept the regenerated view.
// LOCAL providers only (remote providers render server-side).
export function detectRowDrift(baseText, features) {
  if (!baseText) return [];
  const byCode = new Map(features.map(f => [f.code, f]));
  const written = writtenEntries(baseText);
  const drift = [];
  for (const row of parseRoadmap(baseText)) {
    const f = byCode.get(row.code);
    if (!f) continue; // anonymous / not-backed rows are the validator's business
    // The writer leaves the row of a handwritten entry as it is, so an add loses nothing of it.
    // `compose roadmap check` still names copies that disagree.
    if (hasWrittenPlace(f, written)) continue;
    const fields = [];
    if (row.status && row.status !== f.status) fields.push(`status ${row.status} vs feature.json ${f.status}`);
    // parseRoadmap strips `**` from descriptions (roadmap-parser.js), so strip it
    // from the feature side too: compare like with like.
    if ((row.description ?? '').trim() !== String(f.description ?? '').replace(/\*\*/g, '').trim()) fields.push('description');
    if (fields.length) drift.push({ code: row.code, fields });
  }
  return drift;
}

async function assertNoRowDrift(cwd, provider, { force, label }) {
  if (force || !isLocalProvider(provider)) return;
  const drift = detectRowDrift(readRoadmapBase(resolveRoadmapPath(cwd)), await provider.listFeatures());
  if (!drift.length) return;
  const err = new Error(
    `${label}: aborted — ROADMAP.md rows differ from their feature.json, and regenerating would silently ` +
    `rewrite them: ${drift.map(d => `${d.code} (${d.fields.join(', ')})`).join('; ')}. ` +
    `No changes were written. Bring the feature.json files in line with the right side, or pass force: true.`
  );
  err.code = 'ROADMAP_ROW_DRIFT';
  err.drift = drift;
  throw err;
}

// Pre-commit roundtrip guard (LOCAL providers only — remote providers render
// server-side and are out of scope for COMP-ROADMAP-RT). Runs checkRoundtrip on
// the prospective feature set BEFORE persistence; throws (unless force) when the
// render won't stabilize, so canonical feature.json is never written ahead of a
// broken view. Returns the RoundtripResult on success.
//
// Blocks only on fixed-point divergence (a visibly churning rendered view)
// and on text of a person that the render would lose. Rows that differ from their
// record are surfaced by the validator (Task 6 / validate_project), not blocked here.
// Return only the small diagnostic fields; `canonical` is the full regenerated ROADMAP and must not leak into MCP writer results.
export async function roundtripGuard(cwd, provider, mutate, { force, label }) {
  const current = await provider.listFeatures();
  const projected = mutate(current.map(f => ({ ...f })));
  const roadmapPath = resolveRoadmapPath(cwd);
  // Read the existing ROADMAP as the regen base, but only when it's a readable
  // regular file. If the path is missing, a directory, or otherwise unreadable,
  // treat the base as empty: the guard must never mask the downstream
  // renderRoadmap partial-write error (which surfaces that I/O fault with the
  // correct ROADMAP_PARTIAL_WRITE envelope after feature.json is committed).
  const baseText = readRoadmapBase(roadmapPath);
  const rt = checkRoundtrip(baseText, projected, { now: '0000-00-00' });
  // Text of a person is never given up, with force neither. A file that is not written loses nothing.
  const lost = rt.diffs.find((d) => d.kind === 'LOSSLESS_TEXT');
  if (lost && !isNarrativeOwned(cwd) && !preserveRoadmap(cwd)) throw textError(lost.fault);
  if (!rt.fixedPoint && !force) {
    const d = rt.diffs.find(x => x.kind === 'FIXED_POINT_DIVERGENCE');
    const err = new Error(
      `${label}: aborted — ROADMAP.md would not be a generation fixed point ` +
      `(${d?.detail ?? 'diverges on regen'}). No changes were written. ` +
      `Pass force: true to commit anyway.`
    );
    err.code = 'ROUNDTRIP_NOT_FIXED_POINT';
    throw err;
  }
  return {
    fixedPoint: rt.fixedPoint,
    lossless: rt.lossless,
    passes: rt.passes,
    diffs: rt.diffs,
  };
}

// Audit-log writes are best-effort: a failed append must NOT roll back a
// committed mutation (per design Decision 2 and docs/mcp.md). Log a warning
// and continue.
//
// Routes through provider.appendEvent so GitHubProvider can post
// <!--compose-event--> comments + mirror Projects v2. LocalFileProvider
// delegates to feature-events.js#appendEvent producing byte-identical output.
export async function safeAppendEvent(cwd, event) {
  try {
    const provider = await getProvider(cwd);
    await provider.appendEvent(event.code, event);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[feature-writer] audit append failed for ${event.tool} ${event.code ?? ''}: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
// setFeatureStatus
// ---------------------------------------------------------------------------

/**
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.code
 * @param {string} args.status
 * @param {string} [args.reason]
 * @param {string} [args.commit_sha]
 * @param {boolean} [args.force]
 * @param {boolean} [args.projected] The caller changes the vision item itself, so it is not projected from here.
 * @param {string} [args.idempotency_key]
 */
export async function setFeatureStatus(cwd, args) {
  validateStatusChange(cwd, args);
  return maybeIdempotent({ ...args, cwd }, async () => {
    const provider = await getProvider(cwd);

    const result = await withStatusLock(cwd, () => changeStatus(cwd, provider, args));
    if (result.noop || args.projected) return result; // `projected`: the caller writes the item itself

    // COMP-MCP-VALIDATE-3: project the new status onto vision-state so it stays
    // in sync with the canonical feature.json instead of drifting as an orphan
    // surface. Best-effort — vision-state is a downstream mirror, so its
    // unavailability must never fail the canonical feature.json/ROADMAP write.
    // Runs only on a real transition (the from===to noop returns above);
    // pre-existing drift on an unchanged status is the migration's job.
    // VisionWriter is dual-dispatch (REST when the server is up → the in-memory
    // store stays the single writer authority; atomic file write when down).
    try {
      const { VisionWriter } = await import('./vision-writer.js');
      const { featureStatusToVisionStatus } = await import('./status-projection.js');
      // The lock is released, so a later change may already be in: show the status the record has now.
      const now = isLocalProvider(provider) ? (await provider.getFeature(args.code))?.status : result.to;
      const visStatus = featureStatusToVisionStatus(now ?? result.to);
      if (visStatus) {
        const writer = VisionWriter.forProject(cwd);
        const item = await writer.findFeatureItem(args.code);
        if (item) await writer.updateItemStatus(item.id, visStatus);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[feature-writer] vision-state projection failed for ${args.code}: ${err.message}`);
    }

    return result;
  });
}

function validateStatusChange(cwd, args) {
  assertLegacyWriter(cwd, args.code);
  validateCode(args.code);
  if (!STATUSES.has(args.status)) {
    throw new Error(`feature-writer: invalid status "${args.status}" — must be one of ${[...STATUSES].join(', ')}`);
  }
}

/** The item writer edits fields and status together. Keep both in the same critical section, without projecting back into the caller. */
export async function withFeatureEdit(cwd, code, edit) {
  const provider = await getProvider(cwd);
  return withStatusLock(cwd, () => edit(provider, (status, reason) => {
    const args = { code, status, reason };
    validateStatusChange(cwd, args);
    return changeStatus(cwd, provider, args, { deferEvent: true });
  }));
}

/** Read, check, write and render one status change. The caller holds the status lock. */
async function changeStatus(cwd, provider, args, { deferEvent = false } = {}) {
  const feature = await provider.getFeature(args.code);
  if (!feature) {
    throw new Error(`feature-writer: feature "${args.code}" not found`);
  }

  const from = feature.status;
  const to = args.status;

  if (from === to) {
    return { code: args.code, from, to, ts: new Date().toISOString(), noop: true };
  }
  // `derived`: the item was killed already, and its record follows.
  if (to === 'KILLED' && !args.derived) refuseKillBesideBuild(cwd, args.code);

  // COMP-COMPLETION-GATE slice 3 (AC-9, Decision 8): COMPLETE is not a status
  // this writer can set. Not with `force`, not with `derived`, not with an
  // override token — unconditionally. A completion is a transition WITH
  // evidence (a real commit, an attested test run, a guarded ledger entry),
  // and the one place that verifies those is the completion gate, which then
  // performs the COMPLETE write itself through `persistFeatureRaw`. Every
  // other caller that used to reach COMPLETE through here was a bypass:
  // `set_feature_status` (path 5), the reconciler's derived projection (path
  // 10), `projectFeatureStatus(phase:'complete')`, and the sibling-repo
  // xref-push. There is no marker that lets a caller through, because any
  // marker this module exported would be importable by the callers it exists
  // to refuse.
  if (to === 'COMPLETE') {
    const e = new Error(
      `feature-writer: refusing to set ${args.code} to COMPLETE — status flips to COMPLETE go ` +
      `through the completion gate only (record_completion / \`compose record-completion\` / ` +
      `the build runner at terminalization), which verifies commit + test evidence and takes ` +
      `the guarded transition. \`force\` and \`derived\` do not apply.`,
    );
    e.code = 'COMPLETE_VIA_GATE_ONLY';
    throw e;
  }

  const allowed = TRANSITIONS[from] ?? [];
  // `derived: true` marks a lifecycle-authoritative projection (COMP-MCP-ENFORCE
  // Slice 2, lifecycle-as-truth): the roadmap transition table is not the
  // authority for lifecycle-driven status, so the table check is skipped — but
  // the roundtrip fixed-point guard below still applies (this is NOT `force`).
  if (!allowed.includes(to) && !args.force && !args.derived) {
    throw new Error(
      `feature-writer: invalid transition for ${args.code}: ${from} → ${to}. ` +
      `Allowed from ${from}: [${allowed.join(', ') || 'none'}]. ` +
      `Pass force: true to override.`
    );
  }

  // Build the updated feature object. We use persistFeatureRaw (not putFeature)
  // because putFeature rejects status deltas by contract. Transition policy
  // enforcement has already happened above — this is the raw persistence step.
  const updated = { ...feature, status: to };
  if (args.commit_sha) updated.commit_sha = args.commit_sha;
  if (isLocalProvider(provider)) assertRecordsReadable(cwd);

  let roundtrip = null;
  if (isLocalProvider(provider)) {
    roundtrip = await roundtripGuard(cwd, provider,
      (feats) => feats.map(f => f.code === args.code ? updated : f),
      { force: args.force, label: 'set_feature_status' });
  }

  await provider.persistFeatureRaw(args.code, updated);
  try {
    await provider.renderRoadmap(isLocalProvider(provider) ? { code: args.code, from, to } : undefined);
  } catch (err) {
    throw partialWriteError(
      `set_feature_status: feature.json for "${args.code}" was changed (${from} → ${to}), but ${roadmapKept(err)} Review the saved edit first. Check any handwritten status against the record and correct it by hand. For generated rows run \`compose roadmap generate\` to bring it up to date.`,
      err,
    );
  }

  const event = {
    tool: 'set_feature_status',
    code: args.code,
    from,
    to,
    idempotency_key: args.idempotency_key,
  };
  if (args.reason) event.reason = args.reason;
  if (args.commit_sha) event.commit_sha = args.commit_sha;
  if (args.force && !allowed.includes(to)) event.forced = true;
  if (args.derived && !allowed.includes(to)) event.derived = true;
  if (deferEvent) return { confirm: () => safeAppendEvent(cwd, event) };
  await safeAppendEvent(cwd, event);

  return { code: args.code, from, to, ts: new Date().toISOString(), roundtrip };
}

// ---------------------------------------------------------------------------
// roadmapDiff
// ---------------------------------------------------------------------------

/**
 * @param {string} cwd
 * @param {object} [args]
 * @param {string|number|Date} [args.since='24h']
 * @param {string} [args.feature_code]
 * @param {string} [args.tool]
 */
export function roadmapDiff(cwd, args = {}) {
  const since = args.since ?? '24h';
  const rawEvents = readEvents(cwd, {
    since,
    code: args.feature_code,
    tool: args.tool,
  });

  // Filter out internal reconciliation events that aren't user-driven mutations.
  // `roadmap_drift` events fire when a curated phase override diverges from
  // the auto-rollup; they're observability output, not roadmap changes.
  const events = rawEvents.filter(e => e.tool !== 'roadmap_drift');

  const added = [];
  const status_changed = [];
  for (const e of events) {
    if (e.tool === 'add_roadmap_entry' && e.code) {
      added.push(e.code);
    }
    if (e.tool === 'set_feature_status' && e.code && e.from !== e.to) {
      status_changed.push({ code: e.code, from: e.from, to: e.to });
    }
  }

  return { events, added, status_changed };
}

// ---------------------------------------------------------------------------
// Linker — COMP-MCP-ARTIFACT-LINKER
// ---------------------------------------------------------------------------

const LINK_KINDS = new Set([
  'surfaced_by', 'blocks', 'depends_on',
  'follow_up', 'supersedes', 'related',
]);

const CANONICAL_ARTIFACT_NAMES = new Set([
  'design.md', 'prd.md', 'architecture.md',
  'blueprint.md', 'plan.md', 'report.md',
]);

function validateRepoPath(cwd, path) {
  if (typeof path !== 'string' || path.length === 0) {
    throw new Error('feature-writer: path must be a non-empty string');
  }
  if (path.startsWith('/') || path.startsWith('~')) {
    throw new Error(`feature-writer: path must be repo-relative, got "${path}"`);
  }
  const normalized = normalize(path);
  if (normalized.split(sep).includes('..')) {
    throw new Error(`feature-writer: path must not contain ".." after normalization, got "${path}"`);
  }
  const realCwd = realpathSync(cwd);
  const resolved = resolve(realCwd, normalized);
  if (!resolved.startsWith(realCwd + sep) && resolved !== realCwd) {
    throw new Error(`feature-writer: path "${path}" resolves outside cwd`);
  }
  if (!existsSync(resolved)) {
    throw new Error(`feature-writer: path "${path}" does not exist`);
  }
  // Resolve symlinks AFTER existence check and verify the real target also
  // lives under cwd. This blocks repo-internal symlinks that escape (e.g.
  // docs/features/FOO/leak -> /etc/passwd). Mirrors the symlink hardening
  // in server/artifact-manager.js.
  const realResolved = realpathSync(resolved);
  if (!realResolved.startsWith(realCwd + sep) && realResolved !== realCwd) {
    throw new Error(`feature-writer: path "${path}" symlinks outside cwd`);
  }
  if (!statSync(realResolved).isFile()) {
    throw new Error(`feature-writer: path "${path}" must point at a file (got directory or other)`);
  }
  return normalized;
}

function rejectCanonicalArtifact(featuresDir, featureCode, normalizedPath) {
  // Reject paths like <featuresDir>/<CODE>/design.md, prd.md, etc.
  const file = basename(normalizedPath);
  if (!CANONICAL_ARTIFACT_NAMES.has(file)) return;
  // The canonical files live under the feature folder. If this path points
  // inside the feature's own folder, refuse — those are auto-discovered.
  const parent = dirname(normalizedPath);
  if (parent.endsWith(`${featuresDir}/${featureCode}`)) {
    throw new Error(
      `feature-writer: "${file}" inside the feature folder is a canonical artifact; ` +
      `it is auto-discovered by assess_feature_artifacts and should not be linked explicitly.`
    );
  }
}

/**
 * Register a non-canonical artifact (snapshot, journal, finding, etc.) on a
 * feature. Canonical artifacts (design.md, plan.md, ...) are auto-discovered
 * by ArtifactManager and rejected here.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.feature_code
 * @param {string} args.artifact_type
 * @param {string} args.path - repo-relative
 * @param {number} [args.line] - required when artifact_type is "incident"
 * @param {string} [args.status]
 * @param {boolean} [args.force]
 * @param {string} [args.idempotency_key]
 */
export async function linkArtifact(cwd, args) {
  assertLegacyWriter(cwd, args.feature_code);
  validateCode(args.feature_code);
  if (!ARTIFACT_TYPES.includes(args.artifact_type)) {
    const err = new Error(`artifact_type must be one of: ${ARTIFACT_TYPES.join(', ')}`);
    err.code = 'ARTIFACT_TYPE_INVALID';
    throw err;
  }
  const normalizedPath = validateRepoPath(cwd, args.path);
  const incident = args.artifact_type === 'incident' ? readIncidentLine(cwd, normalizedPath, args.line) : null;
  const featuresDir = loadFeaturesDir(cwd);
  rejectCanonicalArtifact(featuresDir, args.feature_code, normalizedPath);

  return maybeIdempotent({ ...args, cwd }, async () => {
    const provider = await getProvider(cwd);

    const feature = await provider.getFeature(args.feature_code);
    if (!feature) {
      throw new Error(`feature-writer: feature "${args.feature_code}" not found`);
    }

    const artifacts = Array.isArray(feature.artifacts) ? [...feature.artifacts] : [];
    const matchIdx = artifacts.findIndex(
      a => a.type === args.artifact_type && a.path === normalizedPath
        && (!incident || a.line === incident.line)
    );

    if (matchIdx !== -1 && !args.force) {
      return {
        feature_code: args.feature_code,
        artifact_type: args.artifact_type,
        path: normalizedPath,
        ...(incident ? { line: incident.line } : {}),
        noop: true,
      };
    }

    const entry = { type: args.artifact_type, path: normalizedPath };
    if (incident) { entry.line = incident.line; entry.text = incident.text; }
    if (args.status) entry.status = args.status;

    if (matchIdx !== -1) artifacts[matchIdx] = entry;
    else artifacts.push(entry);

    await provider.putFeature(args.feature_code, { ...feature, artifacts });

    await safeAppendEvent(cwd, {
      tool: 'link_artifact',
      code: args.feature_code,
      artifact_type: args.artifact_type,
      path: normalizedPath,
      line: incident ? incident.line : undefined,
      forced: matchIdx !== -1 ? true : undefined,
      idempotency_key: args.idempotency_key,
    });

    return {
      feature_code: args.feature_code,
      artifact_type: args.artifact_type,
      path: normalizedPath,
      ...(incident ? { line: incident.line, text: incident.text } : {}),
    };
  });
}

// COMP-DOGFOOD-CONTROL-INCIDENT-1: an `incident` artifact points at one ledger
// line. The line must exist and be a ledger entry (`- `); its first 200
// characters are stored so a later rewrite of the file shows up in validate_feature.
export const INCIDENT_TEXT_MAX = 200;
function readIncidentLine(cwd, normalizedPath, line) {
  const fail = (why) => {
    const err = new Error(`INCIDENT_LINE_INVALID: ${normalizedPath}: ${why}`);
    err.code = 'INCIDENT_LINE_INVALID';
    throw err;
  };
  if (!Number.isInteger(line) || line < 1) fail('artifact_type "incident" requires line (integer, at least 1)');
  const lines = readDocument(resolve(realpathSync(cwd), normalizedPath)).split('\n');
  if (line > lines.length) fail(`line ${line} does not exist (file has ${lines.length} lines)`);
  const text = lines[line - 1];
  if (!text.startsWith('- ')) fail(`line ${line} does not start with "- " (not a ledger line)`);
  return { line, text: text.slice(0, INCIDENT_TEXT_MAX) };
}

/**
 * Register a typed cross-feature link.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.from_code
 * @param {string} args.to_code
 * @param {string} args.kind - one of LINK_KINDS
 * @param {string} [args.note]
 * @param {boolean} [args.force]
 * @param {string} [args.idempotency_key]
 */
export async function linkFeatures(cwd, args) {
  assertLegacyWriter(cwd, args.from_code);
  validateCode(args.from_code);

  // COMP-MCP-XREF-SCHEMA #15: external cross-project references. These do NOT
  // resolve through same-project `to_code` semantics, so the validateCode /
  // self-link / LINK_KINDS guards below are skipped for kind:"external".
  if (args.kind === 'external') {
    return linkFeatureExternal(cwd, args);
  }

  validateCode(args.to_code);
  if (args.from_code === args.to_code) {
    throw new Error(`feature-writer: cannot link a feature to itself ("${args.from_code}")`);
  }
  if (!LINK_KINDS.has(args.kind)) {
    throw new Error(
      `feature-writer: invalid link kind "${args.kind}". ` +
      `Allowed: ${[...LINK_KINDS].join(', ')}`
    );
  }

  return maybeIdempotent({ ...args, cwd }, async () => {
    const provider = await getProvider(cwd);

    const feature = await provider.getFeature(args.from_code);
    if (!feature) {
      throw new Error(`feature-writer: feature "${args.from_code}" not found`);
    }

    const links = Array.isArray(feature.links) ? [...feature.links] : [];
    const matchIdx = links.findIndex(
      l => l.kind === args.kind && l.to_code === args.to_code
    );

    // Re-issuing an existing link without force is a no-op — it introduces no
    // new state, so it short-circuits BEFORE the dangling guard (otherwise an
    // idempotent retry of a previously-forced forward-ref would wrongly throw).
    if (matchIdx !== -1 && !args.force) {
      return { from_code: args.from_code, to_code: args.to_code, kind: args.kind, noop: true };
    }

    // COMP-MCP-VALIDATE-1: reject a dangling target for genuinely new/updated
    // links. Checked after the source-existence guard (a missing source is the
    // more fundamental error). `force` overrides for intentional forward-refs
    // (link A→B before B is scaffolded).
    const targetMissing = !knownFeatureCodes(cwd).has(args.to_code);
    if (targetMissing && !args.force) {
      throw new FeatureWriteValidationError(
        'DANGLING_LINK_FEATURES_TARGET',
        [`${args.to_code} does not exist in any source (pass force to override)`],
      );
    }

    const entry = { kind: args.kind, to_code: args.to_code };
    if (args.note) entry.note = args.note;

    if (matchIdx !== -1) links[matchIdx] = entry;
    else links.push(entry);

    // allowForwardRefs only matters when the target is missing (force path);
    // when it exists the chokepoint existence re-check passes anyway.
    await provider.putFeature(args.from_code, { ...feature, links }, { allowForwardRefs: targetMissing });

    await safeAppendEvent(cwd, {
      tool: 'link_features',
      code: args.from_code,
      to_code: args.to_code,
      kind: args.kind,
      note: args.note,
      forced: matchIdx !== -1 ? true : undefined,
      forced_dangling: (args.force && targetMissing) ? true : undefined,
      idempotency_key: args.idempotency_key,
    });

    return { from_code: args.from_code, to_code: args.to_code, kind: args.kind };
  });
}

// ---------------------------------------------------------------------------
// rewriteLinks — replace a feature's entire links[] array in one write
// ---------------------------------------------------------------------------

/**
 * Replace `feature.links` wholesale. Unlike linkFeatures (add/upsert-only), this
 * is the removal/repair primitive the reconciler (COMP-MCP-VALIDATE-2) needs:
 * dropping danglings and repairing invalid kinds in a SINGLE write so the
 * whole-array validation in putFeature can't block one fix behind another.
 * The caller computes the corrected array; this persists it through the same
 * VALIDATE-1 guard (delta-aware existence) and audit chokepoint as the other
 * link writers.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.from_code
 * @param {Array<{kind:string,to_code?:string,note?:string,provider?:string}>} args.links
 * @param {boolean} [args.allowForwardRefs] — permit a known-good forward ref target
 * @param {string} [args.idempotency_key]
 */
export async function rewriteLinks(cwd, args) {
  assertLegacyWriter(cwd, args.from_code);
  validateCode(args.from_code);
  if (!Array.isArray(args.links)) {
    throw new Error('feature-writer: rewriteLinks requires args.links to be an array');
  }
  return maybeIdempotent({ ...args, cwd }, async () => {
    const provider = await getProvider(cwd);
    const feature = await provider.getFeature(args.from_code);
    if (!feature) {
      throw new Error(`feature-writer: feature "${args.from_code}" not found`);
    }
    const before = Array.isArray(feature.links) ? feature.links.length : 0;
    await provider.putFeature(
      args.from_code,
      { ...feature, links: args.links },
      { allowForwardRefs: args.allowForwardRefs === true },
    );
    await safeAppendEvent(cwd, {
      tool: 'rewrite_links',
      code: args.from_code,
      before_count: before,
      after_count: args.links.length,
      idempotency_key: args.idempotency_key,
    });
    return { from_code: args.from_code, before_count: before, after_count: args.links.length };
  });
}

// ---------------------------------------------------------------------------
// setRoadmapRowStatus — surgical single-cell ROADMAP status edit
// ---------------------------------------------------------------------------

const RAW_CELL = /(?<!\\)\|/;

/**
 * Replace ONLY the Status cell of a feature's ROADMAP.md table row, leaving every
 * other byte of the file untouched. Used by the reconciler to heal a
 * ROADMAP-row↔feature.json status drift when feature.json is already canonical.
 *
 * A full renderRoadmap() is unsafe here: on any ROADMAP that is not already in
 * exact generated form it appends a generated section beside the hand-authored
 * one, producing duplicate conflicting rows (COMP-MCP-VALIDATE-2 finding). This
 * surgical edit mirrors the validator's column-aware row parser
 * (feature-validator.js:139-203): it locates the table by header (Feature/Status
 * columns), finds the data row whose code matches, and rewrites just the status
 * token in that cell — preserving spacing and any emphasis markers.
 *
 * ROADMAP uses the same UPPERCASE status vocabulary as feature.json, so `status`
 * is written verbatim (no projection).
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.code
 * @param {string} args.status — canonical UPPERCASE status (e.g. 'IN_PROGRESS')
 * @param {string} [args.idempotency_key]
 * @returns {Promise<{code:string, changed:boolean, from?:string, to?:string}>}
 */
export async function setRoadmapRowStatus(cwd, args) {
  assertLegacyWriter(cwd, args.code);
  validateCode(args.code);
  if (!STATUSES.has(args.status)) {
    throw new Error(`feature-writer: invalid status "${args.status}"`);
  }
  return maybeIdempotent({ ...args, cwd }, () => withStatusLock(cwd, async () => {
    const roadmapPath = resolveRoadmapPath(cwd);
    let text;
    try { text = readDocument(roadmapPath); }
    catch { return { code: args.code, changed: false }; }

    const lines = text.split('\n');
    let codeIdx = -1, statusIdx = -1, inTable = false, sawSeparator = false;
    // Record the LAST matching row, not the first: the validator builds
    // roadmapByCode = new Map(rows.map(...)) so a later duplicate row wins
    // (feature-validator.js:206). Patching the first occurrence on a ROADMAP with
    // duplicate rows would leave the validator's (last) row mismatched → no
    // convergence. Mirror its last-wins semantics.
    let target = null; // { line, cellPos, from }
    const inFence = fenceReader();

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      if (inFence(rawLine)) { inTable = false; continue; } // an example in a code block is no row
      if (/^##\s+/.test(rawLine)) { inTable = false; sawSeparator = false; codeIdx = statusIdx = -1; continue; }
      const rowMatch = rawLine.match(/^\|(.+)\|\s*$/);
      if (!rowMatch) { inTable = false; sawSeparator = false; continue; }
      const cols = splitRoadmapCells(rawLine);
      const lower = cols.map((c) => c.toLowerCase());
      const fCol = lower.findIndex((c) => ['feature', 'code', 'item', 'name'].includes(c));
      const sCol = lower.findIndex((c) => ['status', 'state'].includes(c));
      if (fCol >= 0 && sCol >= 0) { codeIdx = fCol; statusIdx = sCol; inTable = true; sawSeparator = false; continue; }
      if (cols.every((c) => /^[-:]+$/.test(c))) { if (inTable) sawSeparator = true; continue; }
      if (!inTable || !sawSeparator || codeIdx < 0 || statusIdx < 0) continue;
      if (codeIdx >= cols.length || statusIdx >= cols.length) continue;

      const codeRaw = cols[codeIdx].replace(/\*/g, '').replace(/`/g, '').trim();
      if (codeRaw !== args.code) continue;

      // inner-cell index → raw-line index: RAW_CELL splits as splitRoadmapCells does (`\|` is text of a cell, not
      // its end) and keeps every byte: ['', ...innerCells, '']
      // so innerCells[statusIdx] === rawCells[statusIdx+1]. The validator reads the
      // same header-identified cell, so overwriting it converges — including when
      // the current value is a non-canonical alpha status (e.g. "Done").
      const rawCells = rawLine.split(RAW_CELL);
      const cellPos = statusIdx + 1;
      if (cellPos >= rawCells.length) continue;
      const tok = rawCells[cellPos].match(/[A-Za-z_]+/);
      // Require an alpha status token. An empty / purely-numeric cell is too
      // ambiguous to safely rewrite, so skip it (reported as changed:false).
      if (!tok) continue;
      target = { line: i, cellPos, from: tok[0] };
    }

    if (!target) return { code: args.code, changed: false };
    const fromStatus = target.from;
    if (fromStatus === args.status) return { code: args.code, changed: false, from: fromStatus, to: args.status };
    const rawCells = lines[target.line].split(RAW_CELL);
    rawCells[target.cellPos] = rawCells[target.cellPos].replace(/[A-Za-z_]+/, args.status);
    lines[target.line] = rawCells.join('|');

    const out = lines.join('\n');
    replaceRoadmap(roadmapPath, out);

    await safeAppendEvent(cwd, {
      tool: 'set_roadmap_row_status',
      code: args.code,
      from: fromStatus,
      to: args.status,
      idempotency_key: args.idempotency_key,
    });
    return { code: args.code, changed: true, from: fromStatus, to: args.status };
  }));
}

const XREF_PROVIDERS = new Set(['github', 'forgejo', 'local', 'url', 'jira', 'linear', 'notion', 'obsidian']);
const XREF_URL_CLASS = new Set(['url', 'jira', 'linear', 'notion', 'obsidian']);
const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+\-.]*:\/\//;
// Carrier equivalence: the feature.json-link carrier must reject exactly what
// the inline citation grammar (lib/xref-citation.js) rejects at parse time, so
// a stored link can never carry a value #16's resolver would mishandle.
const XREF_GITHUB_EXPECT = new Set(['open', 'closed']);
const XREF_LOCAL_EXPECT = new Set([
  'PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE',
  'SUPERSEDED', 'PARKED', 'BLOCKED', 'KILLED',
]);
// No `#` in either half — the citation grammar uses `#` to delimit the issue
// (gh_target = owner/name#issue), so a repo token containing `#` is not
// representable in the inline carrier. Keep both carriers equivalent.
const XREF_GH_REPO_RE = /^[^\s/#]+\/[^\s/#]+$/;
const XREF_LOCAL_REPO_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Validate the external link variant in-code (the schema enforces the same
 * shape on disk; this gives a clear error at the call site). Mirrors
 * contracts/feature-json.schema.json links external branch.
 */
function validateExternalArgs(args) {
  const p = args.provider;
  if (!p || !XREF_PROVIDERS.has(p)) {
    throw new Error(
      `feature-writer: external link requires provider ∈ {${[...XREF_PROVIDERS].join(', ')}}, got "${p}"`,
    );
  }
  if (args.derive_expect !== undefined) {
    if (p !== 'github' && p !== 'forgejo') {
      throw new Error('feature-writer: derive_expect is only supported for github/forgejo links');
    }
    if (typeof args.derive_expect !== 'boolean') {
      throw new Error('feature-writer: derive_expect must be boolean');
    }
  }
  if (p === 'github') {
    if (!args.repo || !Number.isInteger(args.issue) || args.issue < 1) {
      throw new Error('feature-writer: external github link requires repo + integer issue ≥ 1');
    }
    if (!XREF_GH_REPO_RE.test(args.repo)) {
      throw new Error(`feature-writer: external github repo "${args.repo}" must be "owner/name"`);
    }
    if (args.expect != null && !XREF_GITHUB_EXPECT.has(args.expect)) {
      throw new Error(`feature-writer: external github expect must be open|closed, got "${args.expect}"`);
    }
    if (args.push != null && typeof args.push !== 'boolean') {
      throw new Error(`feature-writer: external github push must be boolean, got "${args.push}"`);
    }
    if (args.expect_labels != null
        && (!Array.isArray(args.expect_labels)
            || !args.expect_labels.every((l) => typeof l === 'string' && l.length > 0))) {
      throw new Error('feature-writer: external github expect_labels must be an array of non-empty strings');
    }
  } else if (p === 'forgejo') {
    if (!args.repo || !Number.isInteger(args.issue) || args.issue < 1) {
      throw new Error('feature-writer: external forgejo link requires repo + integer issue ≥ 1');
    }
    if (!XREF_GH_REPO_RE.test(args.repo)) {
      throw new Error(`feature-writer: external forgejo repo "${args.repo}" must be "owner/name"`);
    }
    if (args.expect != null && !XREF_GITHUB_EXPECT.has(args.expect)) {
      throw new Error(`feature-writer: external forgejo expect must be open|closed, got "${args.expect}"`);
    }
    if (args.push != null && typeof args.push !== 'boolean') {
      throw new Error(`feature-writer: external forgejo push must be boolean, got "${args.push}"`);
    }
    if (args.expect_labels != null
        && (!Array.isArray(args.expect_labels)
            || !args.expect_labels.every((l) => typeof l === 'string' && l.length > 0))) {
      throw new Error('feature-writer: external forgejo expect_labels must be an array of non-empty strings');
    }
  } else if (p === 'local') {
    if (args.expect_labels != null) {
      throw new Error('feature-writer: expect_labels is github/forgejo-only (no labels on a local ref)');
    }
    if (!args.repo || !args.to_code) {
      throw new Error('feature-writer: external local link requires repo + to_code');
    }
    if (!XREF_LOCAL_REPO_RE.test(args.repo) || args.repo === '.' || args.repo === '..') {
      throw new Error(
        `feature-writer: external local repo "${args.repo}" must be a single sibling directory name `
        + '([A-Za-z0-9._-], no path separators or "."/"..")',
      );
    }
    if (!FEATURE_CODE_RE.test(args.to_code)) {
      throw new Error(
        `feature-writer: external local to_code "${args.to_code}" must match ${FEATURE_CODE_RE}`,
      );
    }
    if (args.expect != null && !XREF_LOCAL_EXPECT.has(args.expect)) {
      throw new Error(
        `feature-writer: external local expect must be one of ${[...XREF_LOCAL_EXPECT].join('|')}, got "${args.expect}"`,
      );
    }
  } else if (XREF_URL_CLASS.has(p)) {
    if (args.expect_labels != null) {
      throw new Error('feature-writer: expect_labels is github/forgejo-only (no labels on a url-class ref)');
    }
    if (!args.url) {
      throw new Error(`feature-writer: external ${p} link (url-class) requires url`);
    }
    if (!URI_SCHEME_RE.test(args.url)) {
      throw new Error(`feature-writer: url must be a valid URI (got: ${args.url})`);
    }
    // url-class: `expect` is recorded but never resolved (parity with the
    // citation grammar, which also accepts but ignores it) — no validation.
  }
}

/**
 * Store a kind:"external" cross-project reference on the source feature.
 * Idempotency key is (kind=external, provider, repo, issue|to_code|url) so a
 * re-link of the same external pointer is a noop. Read-only with respect to
 * the cited repo/issue — this only writes the citing feature.json.
 */
async function linkFeatureExternal(cwd, args) {
  validateExternalArgs(args);

  return maybeIdempotent({ ...args, cwd }, async () => {
    const provider = await getProvider(cwd);
    const feature = await provider.getFeature(args.from_code);
    if (!feature) {
      throw new Error(`feature-writer: feature "${args.from_code}" not found`);
    }

    const links = Array.isArray(feature.links) ? [...feature.links] : [];
    const targetKey = args.provider === 'github'
      ? String(args.issue)
      : args.provider === 'forgejo'
        ? `forgejo:${args.repo}#${args.issue}`
        : args.provider === 'local'
          ? args.to_code
          : args.url;
    const matchIdx = links.findIndex(
      l => l.kind === 'external'
        && l.provider === args.provider
        && (l.repo ?? null) === (args.repo ?? null)
        && (
          l.provider === 'github' ? String(l.issue) === targetKey
            : l.provider === 'forgejo' ? `forgejo:${l.repo}#${l.issue}` === targetKey
              : l.provider === 'local' ? l.to_code === targetKey
                : l.url === targetKey
        ),
    );

    if (matchIdx !== -1 && !args.force) {
      return {
        from_code: args.from_code, kind: 'external',
        provider: args.provider, noop: true,
      };
    }

    const entry = { kind: 'external', provider: args.provider };
    if (args.repo != null) entry.repo = args.repo;
    if (args.issue != null) entry.issue = args.issue;
    if (args.to_code != null) entry.to_code = args.to_code;
    if (args.url != null) entry.url = args.url;
    if (args.expect != null) entry.expect = args.expect;
    if (args.push != null) entry.push = args.push;
    if (args.expect_labels != null) entry.expect_labels = args.expect_labels;
    if (args.derive_expect !== undefined) entry.derive_expect = args.derive_expect;
    if (args.note) entry.note = args.note;

    if (matchIdx !== -1) links[matchIdx] = entry;
    else links.push(entry);

    await provider.putFeature(args.from_code, { ...feature, links });

    await safeAppendEvent(cwd, {
      tool: 'link_features',
      code: args.from_code,
      kind: 'external',
      provider: args.provider,
      note: args.note,
      forced: matchIdx !== -1 ? true : undefined,
      idempotency_key: args.idempotency_key,
    });

    return { from_code: args.from_code, kind: 'external', provider: args.provider };
  });
}

/**
 * Read both canonical and linked artifacts for a feature in one call.
 *
 * Canonical artifacts (design.md/prd.md/architecture.md/blueprint.md/
 * plan.md/report.md inside the feature folder) come from ArtifactManager
 * via a dynamic import (kept out of the static import graph because lib/
 * is consumed by stdio MCP code paths and we don't want to pay
 * server/-side load costs unless the caller asks).
 *
 * Linked artifacts come from feature.json's artifacts[]; each is stamped
 * with a current existence check.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.feature_code
 */
export async function getFeatureArtifacts(cwd, args) {
  validateCode(args.feature_code);
  const provider = await getProvider(cwd);
  const feature = await provider.getFeature(args.feature_code);
  if (!feature) {
    throw new Error(`feature-writer: feature "${args.feature_code}" not found`);
  }

  const realCwd = realpathSync(cwd);
  const linked = (feature.artifacts ?? []).map(a => ({
    type: a.type,
    path: a.path,
    status: a.status,
    exists: existsSync(resolve(realCwd, a.path)),
  }));

  let canonical = null;
  try {
    const { ArtifactManager } = await import('../server/artifact-manager.js');
    const featuresDir = loadFeaturesDir(cwd);
    const featureRoot = resolve(realCwd, featuresDir);
    if (existsSync(featureRoot)) {
      const manager = new ArtifactManager(featureRoot);
      canonical = manager.assess(args.feature_code);
    }
  } catch (err) {
    // Don't fail the whole read if ArtifactManager isn't available — surface
    // the issue via canonical: null and a one-line note.
    canonical = { error: err.message };
  }

  return { feature_code: args.feature_code, canonical, linked };
}

/**
 * Read outgoing and/or incoming links for a feature. Outgoing reads from
 * the source feature's links[]; incoming iterates listFeatures and finds
 * entries that target the requested code.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string} args.feature_code
 * @param {'outgoing'|'incoming'|'both'} [args.direction='both']
 * @param {string} [args.kind]
 */
export async function getFeatureLinks(cwd, args) {
  validateCode(args.feature_code);
  const direction = args.direction ?? 'both';
  if (!['outgoing', 'incoming', 'both'].includes(direction)) {
    throw new Error(
      `feature-writer: invalid direction "${direction}". Allowed: outgoing, incoming, both.`
    );
  }
  const kind = args.kind;

  const provider = await getProvider(cwd);
  const out = { feature_code: args.feature_code };

  if (direction === 'outgoing' || direction === 'both') {
    const feature = await provider.getFeature(args.feature_code);
    if (!feature) {
      throw new Error(`feature-writer: feature "${args.feature_code}" not found`);
    }
    out.outgoing = (feature.links ?? [])
      .filter(l => !kind || l.kind === kind)
      .map((l) => (l.kind === 'external'
        ? {
            kind: l.kind,
            provider: l.provider,
            repo: l.repo,
            issue: l.issue,
            url: l.url,
            to_code: l.to_code,
            expect: l.expect,
            note: l.note,
          }
        : { kind: l.kind, to_code: l.to_code, note: l.note }));
  }

  if (direction === 'incoming' || direction === 'both') {
    const all = await provider.listFeatures();
    const incoming = [];
    for (const f of all) {
      if (f.code === args.feature_code) continue;
      for (const l of (f.links ?? [])) {
        if (l.to_code !== args.feature_code) continue;
        if (kind && l.kind !== kind) continue;
        incoming.push({ kind: l.kind, from_code: f.code, note: l.note });
      }
    }
    out.incoming = incoming;
  }

  return out;
}

// ---------------------------------------------------------------------------
// Exports for tests / introspection
// ---------------------------------------------------------------------------

export const _internals = { TRANSITIONS, STATUSES, COMPLEXITIES, LINK_KINDS };
