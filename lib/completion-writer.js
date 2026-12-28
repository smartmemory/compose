/**
 * completion-writer.js — typed writer for per-feature completion records.
 *
 * Sub-ticket #5 of COMP-MCP-FEATURE-MGMT (COMP-MCP-COMPLETION).
 *
 * Two operations:
 *   recordCompletion(cwd, args)  — append (or replace) a completion record on feature.json
 *   getCompletions(cwd, opts)    — read + filter completion records across features
 *
 * Storage: feature.json completions[] (append-mostly, oldest-first on disk).
 * Idempotency: storage-level dedup on completion_id = <feature_code>:<commit_sha>;
 *              optional caller-supplied idempotency_key via checkOrInsert.
 * Concurrency: per-feature advisory lock at
 *   <cwd>/.compose/data/locks/feature-<feature_code>.lock
 *   (Decision 10; lib/dir-lock.js).
 *
 * The completion gate is lazy-imported inside the writer to avoid circular load
 * (gate → writer → gate). The lazy import is intentional and must stay inside
 * the function. Since COMP-COMPLETION-GATE slice 3 this writer never flips
 * status itself: the completing path (set_status ≠ false) delegates to the
 * gate, and the gate calls back with set_status:false for the record write.
 *
 * No HTTP, no transport awareness.
 */

import { join, posix } from 'path';

import { readFeature, listFeatures } from './feature-json.js';
import { loadFeaturesDir } from './project-paths.js';
import { lockStatus } from './status-lock.js';
import { acquireDirLock } from './dir-lock.js';
import { normalizeSince, recordFeatureEvent } from './feature-events.js';
import { checkOrInsert, validateIdempotencyKey } from './idempotency.js';
import { enrolledFeatures, noFeatureFolder, sharedName } from './roadmap-reader/enrolled-feature.js';
import { FEATURE_CODE_RE_STRICT as FEATURE_CODE_RE } from './feature-code.js';

// providerFor is imported lazily to avoid the load-time cycle:
// factory.js → local-provider.js → completion-writer.js
async function getProvider(cwd) {
  const { providerFor } = await import('./tracker/factory.js');
  return providerFor(cwd);
}

// ---------------------------------------------------------------------------
// Constants + regexes
// ---------------------------------------------------------------------------
const SHA_RE          = /^[0-9a-f]{40}$/i;   // FULL SHA only (Decision 9). Case-insensitive input; normalize to lowercase.
const SHORT_LEN       = 8;                    // Display only — never the dedup key.
// git's null-SHA. Stamped for a commit-less completion (non-git workspace —
// COMP-PATHS-EXTERNAL Decision 6b). Schema-valid (matches SHA_RE) and a
// well-known "no commit" marker, so no schema or downstream change is needed.
const NULL_SHA        = '0'.repeat(40);
// Monotonic per-process counter so distinct commit-less completions get
// distinct completion_ids even within the same millisecond.
let _nocommitSeq      = 0;
const DEFAULT_LIMIT   = 50;
const MAX_LIMIT       = 500;

// ---------------------------------------------------------------------------
// Lock helpers
// ---------------------------------------------------------------------------

const LOCK_TIMEOUT_MS = 5000;

function featureLockFile(cwd, featureCode) {
  return join(cwd, '.compose', 'data', 'locks', `feature-${featureCode}.lock`);
}

const acquireFeatureLock = (cwd, featureCode) => acquireDirLock(featureLockFile(cwd, featureCode), { timeoutMs: LOCK_TIMEOUT_MS });

// ---------------------------------------------------------------------------
// Typed-error helpers
// ---------------------------------------------------------------------------

function inputError(message) {
  const e = new Error(message);
  e.code = 'INVALID_INPUT';
  return e;
}

function notFoundError(code, cwd) {
  const e = new Error(`completion-writer: ${noFeatureFolder(cwd, code)}`);
  e.code = 'FEATURE_NOT_FOUND';
  return e;
}

function completionRefusedError(gated) {
  const reasons = (gated.reasons || []).join('; ') || 'refused';
  const e = new Error(
    `completion-writer: completion of "${gated.featureCode}" refused at ${gated.refusedAt} — ${reasons}. ` +
    `Nothing was written.`,
  );
  e.code = 'COMPLETION_REFUSED';
  e.refusedAt = gated.refusedAt;
  e.reasons = gated.reasons || [];
  if (gated.error) e.cause = gated.error;
  return e;
}

// ---------------------------------------------------------------------------
// Path validation
// ---------------------------------------------------------------------------

function validateRepoRelativePath(p) {
  if (typeof p !== 'string' || p.length === 0) {
    throw inputError('files_changed: each entry must be a non-empty string');
  }
  if (p.includes('\0')) {
    throw inputError(`files_changed: entry contains NUL byte: "${p}"`);
  }
  // files_changed stays repo-relative on purpose — absolute paths are a
  // path-safety hazard (e.g. "/etc/passwd") and no caller needs them: the
  // commit-less (external) ship path passes []. (COMP-PATHS-EXTERNAL: kept the
  // guard rather than widen it for an unused capability.)
  if (p.startsWith('/')) {
    throw inputError(`files_changed: absolute paths not allowed: "${p}"`);
  }
  if (p.includes('\\')) {
    throw inputError(`files_changed: use POSIX separators (no backslashes): "${p}"`);
  }
  const normalized = posix.normalize(p);
  if (normalized !== p) {
    throw inputError(`files_changed: path "${p}" must already be normalized (got "${normalized}")`);
  }
  if (normalized.startsWith('../') || normalized === '..') {
    throw inputError(`files_changed: ".." escape rejected: "${p}"`);
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** COMP-VERIFY-FLOW-1: the gate's key for the user-flow results a record keeps (see recordCompletion). */
export const VERIFY_FLOWS = Symbol('compose.verify_flows');

/**
 * The gate's key for a completion without a test result: `not-run` or `unconfirmed`. The record then holds
 * `tests_attested` and no `tests_pass`. A Symbol for the same reason: a caller over JSON must state `tests_pass`.
 */
export const TESTS_NOT_ATTESTED = Symbol('compose.tests_not_attested');
const testsOf = (args) => (args[TESTS_NOT_ATTESTED] ? { tests_attested: args[TESTS_NOT_ATTESTED] } : { tests_pass: args.tests_pass });

/**
 * Canonical full-SHA rule for every completion write boundary (Decision 9).
 * Read-side completion filters remain intentionally prefix-permissive.
 */
export function normalizeFullSha(sha) {
  if (typeof sha !== 'string' || sha.trim().length === 0) {
    throw inputError('completion-writer: commit_sha must be a non-empty 40-char hex SHA when provided');
  }
  const trimmedSha = sha.trim();
  if (!SHA_RE.test(trimmedSha)) {
    throw inputError(
      `completion-writer: commit_sha must be a full 40-char hex SHA (Decision 9). ` +
      `Got "${trimmedSha}" (length ${trimmedSha.length}). Short prefixes are rejected before any guard write.`
    );
  }
  return trimmedSha.toLowerCase();
}

/**
 * Validate the pure, non-SHA input shape shared by the completion gate and the
 * record writer. Semantic checks (git evidence, feature state, guard policy)
 * deliberately do not belong here.
 */
export function validateCompletionInputShape(args, { validateTestsPass = true } = {}) {
  // feature_code
  if (typeof args.feature_code !== 'string' || !FEATURE_CODE_RE.test(args.feature_code)) {
    throw inputError(
      `completion-writer: invalid feature_code "${args.feature_code}" — must match ${FEATURE_CODE_RE}`
    );
  }

  // tests_pass — strict boolean once the gate has derived the writer-bound
  // attestation. A gate caller's raw claim is deliberately not a shape input:
  // it may be omitted when a configured test command supplies the attestation.
  if (validateTestsPass && typeof args.tests_pass !== 'boolean') {
    throw inputError(
      `completion-writer: tests_pass must be a boolean, got ${typeof args.tests_pass} "${args.tests_pass}"`
    );
  }

  // files_changed — array of normalized repo-relative paths
  if (!Array.isArray(args.files_changed)) {
    throw inputError('completion-writer: files_changed must be an array');
  }
  for (const p of args.files_changed) {
    validateRepoRelativePath(p);
  }

  // notes — if present, string with no NUL (empty is allowed)
  if (args.notes !== undefined && args.notes !== null) {
    if (typeof args.notes !== 'string') {
      throw inputError('completion-writer: notes must be a string');
    }
    if (args.notes.includes('\0')) {
      throw inputError('completion-writer: notes must not contain NUL bytes');
    }
  }

  // set_status — boolean if present
  if (args.set_status !== undefined && typeof args.set_status !== 'boolean') {
    throw inputError('completion-writer: set_status must be a boolean');
  }

  // built_via — OPTIONAL marker recording the pipeline template a feature was
  // built with (e.g. 'build-quick'). Persisted on feature.json so downstream
  // consumers (e.g. the validator's report-completion check) can tell which
  // lifecycle produced the feature. Must be a lowercase template slug.
  if (args.built_via !== undefined && args.built_via !== null) {
    if (typeof args.built_via !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(args.built_via)) {
      throw inputError(
        `completion-writer: built_via must be a lowercase template slug (e.g. "build-quick"), got "${args.built_via}"`
      );
    }
  }

  // force — boolean if present
  if (args.force !== undefined && typeof args.force !== 'boolean') {
    throw inputError('completion-writer: force must be a boolean');
  }

  // idempotency_key — when truthy (the condition maybeIdempotent uses), it must
  // satisfy the cache's own pure input rule before any irreversible work.
  if (args.idempotency_key) validateIdempotencyKey(args.idempotency_key);
}

function validate(args) {
  validateCompletionInputShape(args, { validateTestsPass: !args[TESTS_NOT_ATTESTED] });
  return {
    commitSha: (args.commit_sha === undefined || args.commit_sha === null)
      ? null
      : normalizeFullSha(args.commit_sha),
  };
}

// ---------------------------------------------------------------------------
// maybeIdempotent helper (mirrors feature-writer.js pattern)
// ---------------------------------------------------------------------------

function maybeIdempotent(args, fn) {
  if (args.idempotency_key) {
    return checkOrInsert(args.cwd, args.idempotency_key, fn).then(({ result }) => result);
  }
  return Promise.resolve().then(fn);
}

// ---------------------------------------------------------------------------
// safeAppendEvent — best-effort; failed append must NOT roll back a committed
// mutation (per sibling-writer convention).
//
// Routes through provider.appendEvent so GitHubProvider can post
// <!--compose-event--> comments. LocalFileProvider delegates to
// feature-events.js#appendEvent producing byte-identical output.
// ---------------------------------------------------------------------------

async function safeAppendEvent(cwd, event) {
  await recordFeatureEvent(cwd, event, { route: 'provider', source: 'completion-writer' });
}

// ---------------------------------------------------------------------------
// recordCompletion
// ---------------------------------------------------------------------------

/**
 * Record a completion bound to a commit SHA on feature.json.
 *
 * @param {string} cwd
 * @param {object} args
 * @param {string}   args.feature_code
 * @param {string}   args.commit_sha       Full 40-char hex SHA (Decision 9)
 * @param {boolean}  args.tests_pass
 * @param {string[]} args.files_changed    Repo-relative normalized POSIX paths
 * @param {string}   [args.notes]
 * @param {boolean}  [args.set_status]     Default true — flip status to COMPLETE
 * @param {boolean}  [args.force]          Replace existing same-(code,sha) record
 * @param {string}   [args.built_via]      Optional template slug (e.g. 'build-quick')
 *                                         stamped onto feature.json (COMP-BUILD-QUICK-1)
 * @param {string}   [args.idempotency_key]
 *
 * @returns {{ feature_code, completion_id, commit_sha, commit_sha_short,
 *             status_changed, status_flip_partial, idempotent, recorded_at }}
 */
export async function recordCompletion(cwd, args) {
  // 1. Validate
  const { commitSha: normalizedCommitSha } = validate(args);

  // COMP-COMPLETION-GATE slice 3 (AC-7, Decision 2): a completion that moves
  // the feature goes THROUGH the gate — evidence, guarded transition, then the
  // gate performs every write (record, status, ROADMAP, vision, events) in
  // §2.3a order. This writer no longer flips status itself: `setFeatureStatus`
  // refuses COMPLETE unconditionally (AC-9), and the only module authorized to
  // raw-write COMPLETE is the gate. `set_status:false` is the record-only path
  // the gate itself calls back into (step 1 of §2.3a) and that evidence-only
  // callers use; it never touches status. No recursion: the gate always passes
  // `set_status:false`.
  if (args.set_status !== false) {
    const { completionGate } = await import('./completion-gate.js');
    const gated = await completionGate({
      featureCode: args.feature_code,
      ...(normalizedCommitSha === null ? {} : { commitSha: normalizedCommitSha }),
      testsPass: args.tests_pass,
      filesChanged: args.files_changed,
      notes: args.notes,
      force: args.force,
      builtVia: args.built_via,
      idempotencyKey: args.idempotency_key,
      workspaceRoot: cwd,
      ...(args.evidence_root ? { evidenceRoot: args.evidence_root } : {}),
      ...(args.mode ? { mode: args.mode } : {}),
    });
    if (!gated.ok) throw completionRefusedError({ featureCode: args.feature_code, ...gated });
    return gated.result;
  }

  // 2. Normalize SHA (omitted/null ⇒ NULL_SHA sentinel — commit-less completion)
  const commit_sha       = normalizedCommitSha === null
    ? NULL_SHA
    : normalizedCommitSha;
  const commit_sha_short = commit_sha.slice(0, SHORT_LEN);
  const feature_code     = args.feature_code;

  // 3. Compute completion_id. For a real commit the SHA makes it stable and
  //    dedup-able. For a commit-less completion (NULL_SHA) the SHA is constant,
  //    so id off the sha would alias every no-commit completion of a feature
  //    onto one record (a re-completion would idempotent-no-op). Derive a
  //    distinct id from a timestamp instead. (COMP-PATHS-EXTERNAL D6b)
  const completion_id = (commit_sha === NULL_SHA)
    ? `${feature_code}:nocommit:${Date.now().toString(36)}-${(_nocommitSeq++).toString(36)}`
    : `${feature_code}:${commit_sha}`;

  // 4. Wrap in maybeIdempotent for caller-key path
  return maybeIdempotent({ ...args, cwd }, async () => {
    // Acquire provider once per operation (resolves factory, no per-call overhead)
    const provider = await getProvider(cwd);

    // 5a. Acquire per-feature advisory lock (Decision 10)
    const release = await acquireFeatureLock(cwd, feature_code);
    let releaseStatus;
    try {
      // The whole record is written back, so no status change may come between the read and the write.
      releaseStatus = await lockStatus(cwd);
      // 5b. Read feature via provider (low-level primitive — no recursion risk)
      const feature = await provider.getFeature(feature_code);
      if (!feature) throw notFoundError(feature_code, cwd);

      // 5c. Snapshot completions array
      const completions = Array.isArray(feature.completions) ? [...feature.completions] : [];

      // 5d. Find existing index
      const idx = completions.findIndex(c => c.completion_id === completion_id);

      // 5e. Idempotent no-op
      if (idx !== -1 && !args.force) {
        return {
          feature_code,
          completion_id,
          commit_sha,
          commit_sha_short,
          status_changed: null,
          status_flip_partial: false,
          idempotent: true,
          recorded_at: completions[idx].recorded_at,
        };
      }

      // 5f. Build record
      const record = {
        completion_id,
        feature_code,                          // stamped at write time (Decision 11)
        commit_sha,
        commit_sha_short,
        ...testsOf(args),
        files_changed: [...args.files_changed],
        recorded_at: new Date().toISOString(),
        recorded_by: process.env.COMPOSE_ACTOR || 'mcp:agent',
      };
      if (args.notes) record.notes = args.notes;
      // COMP-VERIFY-FLOW-1: the declared user flows the gate ran for this
      // completion, each with its evidence id and log. Absent when none ran, so a
      // project with no `verify` block writes exactly the record it always did.
      // Keyed by a Symbol, not a string: MCP/REST args are JSON and cannot carry
      // one, so only the in-process gate can attach flow results to a record.
      const flows = args[VERIFY_FLOWS];
      if (Array.isArray(flows) && flows.length > 0) {
        record.verify_flows = flows.map((f) => ({ ...f }));
      }

      // 5g. Replace or append
      if (idx !== -1) {
        completions[idx] = record;
      } else {
        completions.push(record);
      }

      // 5h. Persist completion record BEFORE status flip (so flip failure doesn't lose the record)
      // Use persistFeatureRaw (policy-free, no status-delta guard) — completion-writer
      // owns its own ordering/locking and only mutates the completions array, not status.
      await provider.persistFeatureRaw(feature_code, {
        ...feature,
        completions,
        // COMP-BUILD-QUICK-1: stamp the build template (e.g. 'build-quick') so the
        // validator can exempt quick-built features from MISSING_COMPLETION_REPORT.
        ...(args.built_via ? { built_via: args.built_via } : {}),
      });

      // 5i. No status flip here. The gate owns it (§2.3a step 2) — see the
      //     delegation at the top of this function. This branch is record-only.
      const set_status = false;
      const status_changed = null;

      // 5j. Audit event (not appended for idempotent no-ops — they return early at 5e)
      const auditEvent = {
        tool: 'record_completion',
        code: feature_code,
        completion_id,
        commit_sha,
        ...testsOf(args),
        set_status,
      };
      if (args.force) auditEvent.force = args.force;
      if (args.idempotency_key) auditEvent.idempotency_key = args.idempotency_key;
      await safeAppendEvent(cwd, auditEvent);

      // 5l. Return
      return {
        feature_code,
        completion_id,
        commit_sha,
        commit_sha_short,
        status_changed,
        status_flip_partial: false,
        idempotent: false,
        recorded_at: record.recorded_at,
      };
    } finally {
      releaseStatus?.();
      release();
    }
  });
}

// ---------------------------------------------------------------------------
// getCompletions
// ---------------------------------------------------------------------------

/**
 * Read completion records across features, with optional filtering.
 *
 * @param {string} cwd
 * @param {object} [opts]
 * @param {string}  [opts.feature_code]  Exact feature code filter
 * @param {string}  [opts.commit_sha]    Full or short-prefix SHA filter (permissive at read time)
 * @param {string}  [opts.since]         Shorthand "7d"/"24h" or ISO date
 * @param {number}  [opts.limit]         Default 50, max 500
 *
 * @returns {{ completions: Array, count: number }}
 */
export function getCompletions(cwd, opts = {}) {
  // 1. Parse filters
  const sinceMs = opts.since ? normalizeSince(opts.since) : null;
  let limit = typeof opts.limit === 'number' ? opts.limit : DEFAULT_LIMIT;
  if (limit < 0) limit = 0;
  if (limit > MAX_LIMIT) limit = MAX_LIMIT;

  // 2. Gather candidate features. What the enrolled roadmap keeps counts, never a feature folder of the same code beside it.
  const featuresDir = loadFeaturesDir(cwd);
  const { byCode, shared } = enrolledFeatures(cwd);
  let features;
  if (opts.feature_code) {
    const code = opts.feature_code;
    if (shared.has(code)) console.warn('[completions] left out: ' + sharedName(code, shared.get(code)));
    const f = byCode.get(code) ?? (shared.has(code) ? null : readFeature(cwd, code, featuresDir));
    features = f ? [f] : [];
  } else {
    features = [...new Set(byCode.values()), ...listFeatures(cwd, featuresDir).filter(({ code }) => !byCode.has(code) && !shared.has(code))];
  }

  // 3. Flatten all completions[] arrays
  // Normalize always-present nullable fields so readers get a uniform shape
  // regardless of hand-edited or legacy records (Decision 11).
  const all = [];
  for (const feature of features) {
    if (!Array.isArray(feature.completions)) continue;
    for (const rec of feature.completions) {
      const normalized = { ...rec };
      if (!Object.prototype.hasOwnProperty.call(normalized, 'feature_code')) {
        normalized.feature_code = null;
      }
      if (!Object.prototype.hasOwnProperty.call(normalized, 'commit_sha_short')) {
        normalized.commit_sha_short = null;
      }
      // A completion of the enrolled roadmap names the time of the commit that landed and no other.
      normalized.recorded_at ??= rec.committed_at;
      all.push(normalized);
    }
  }

  // 4. Filter
  let filtered = all;

  if (opts.commit_sha) {
    const filterSha = opts.commit_sha.trim().toLowerCase();
    if (filterSha.length > 0 && filterSha.length < 4) {
      const err = new Error(
        `commit_sha prefix too short: got ${filterSha.length} char(s), minimum is 4`
      );
      err.code = 'INVALID_INPUT';
      throw err;
    }
    filtered = filtered.filter(rec => {
      if (typeof rec.commit_sha !== 'string') return false;
      return rec.commit_sha === filterSha || rec.commit_sha.startsWith(filterSha);
    });
  }

  if (sinceMs !== null) {
    filtered = filtered.filter(rec => {
      const ms = Date.parse(rec.recorded_at);
      return !isNaN(ms) && ms >= sinceMs;
    });
  }

  // 5. Sort desc by recorded_at
  filtered.sort((a, b) => {
    const ta = Date.parse(a.recorded_at) || 0;
    const tb = Date.parse(b.recorded_at) || 0;
    return tb - ta;
  });

  // 6. Truncate
  const completions = filtered.slice(0, limit);

  // 7. Return — feature_code from the record itself (Decision 11; null if absent)
  return { completions, count: completions.length };
}
