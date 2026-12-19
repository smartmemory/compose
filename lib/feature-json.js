import { ownership } from './roadmap-reader/membership.js';
/**
 * feature-json.js — Read, write, and list feature.json files.
 *
 * Each feature lives at docs/features/<CODE>/feature.json.
 * feature.json is the machine-readable source of truth.
 * ROADMAP.md is generated from these files.
 */

import { scopedSource } from './roadmap-reader/scope.js';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from 'fs';
import { join, basename, dirname, resolve, isAbsolute } from 'path';
import { readdirSync, realpathSync } from 'fs';
import { assertValidLinkShape, assertLinkTargetsExist } from './feature-write-guard.js';
import { resolveFeaturesPath } from './project-paths.js';
import { resolvePathValue } from './paths-core.js';

/**
 * Resolve the features-dir base. `featuresDir` may be relative-to-cwd (legacy,
 * incl. the default), ../-escaping, or absolute (COMP-PATHS-EXTERNAL D7).
 * Identical to join(cwd, featuresDir) for plain relative dirs.
 * @returns {string} absolute features dir
 */
export function featuresBase(cwd, featuresDir) {
  return resolvePathValue(cwd, featuresDir, 'features');
}

/**
 * The stored feature.json: the pack's Feature (code, description, status, phase; FORGE-ONTOLOGY-READY-1, from the
 * ontology seam, never redeclared here) plus Compose's own fields. The status enum stays in
 * contracts/feature-json.schema.json (the pack defers to it).
 * @typedef {import('./ontology/index.js').Feature & FeatureJsonOwn} FeatureJson
 */

/**
 * @typedef {object} FeatureJsonOwn
 * @property {string} [parent] - Parent feature/phase code (e.g., "STRAT-1", "Phase 6")
 * @property {string} [phase] - ROADMAP section heading (NOT the pack's lifecycle phase; G1, decided on row 322: exporters read lifecycle phase from the vision store)
 * @property {number} [position] - Sort order within phase
 * @property {string} [complexity] - S | M | L | XL (from scope step; enforced by COMPLEXITIES in feature-writer.js)
 * @property {object} [profile] - BuildProfile from scope step
 * @property {string} [created] - ISO date
 * @property {string} [updated] - ISO date
 */

function warnRecord({code,reason}) {
  console.warn('Feature record ' + code + ': ' + reason);
}

function readRecord(dir, code, report, changesOnly = false) {
  const file = join(dir, code, 'feature.json');
  if (!existsSync(file)) return null;
  scopedSource(dir, file);
  try {
    const value = JSON.parse(readFileSync(file, 'utf-8'));
    if (value?.code === code) {
      if (changesOnly) {
        const files = value.filesChanged ?? [];
        const statusOK = !Object.hasOwn(value, 'status') || (typeof value.status === 'string' && value.status.trim());
        if (statusOK && Array.isArray(files) && files.every(path => typeof path === 'string' && path.trim()) &&
            (Object.hasOwn(value, 'status') || Array.isArray(value.completions) || Array.isArray(value.filesChanged))) return files;
        throw Error('Invalid change receipt');
      }
      if (typeof value.status === 'string' && value.status.trim()) return value;
      // Historical receipts can exist before a feature acquires a roadmap status.
      if (!Object.hasOwn(value, 'status') && Array.isArray(value.completions)) return value;
    }
  } catch { /* report without file contents or absolute paths */ }
  report({code, reason:'unreadable-record'});
  return null;
}

/**
 * Read a single feature.json.
 *
 * @param {string} cwd - Project root
 * @param {string} code - Feature code
 * @param {string} [featuresDir] - Relative path to features dir (default: docs/features)
 * @returns {FeatureJson|null}
 */
export function readFeature(cwd, code, featuresDir = 'docs/features', report = warnRecord) {
  const target = featuresBase(cwd, featuresDir);
  if (!existsSync(target)) return null;
  const base = scopedSource(cwd, target, { external: isAbsolute(featuresDir) });
  return readRecord(base, code, report);
}

// QA may inspect a file-change receipt from before a status was assigned.
// Only the paths are returned. A receipt cannot create a roadmap feature.
export function readFeatureChanges(cwd, code, featuresDir = 'docs/features', report = warnRecord) {
  const target = featuresBase(cwd, featuresDir);
  if (!existsSync(target)) return null;
  const base = scopedSource(cwd, target, { external: isAbsolute(featuresDir) });
  return readRecord(base, code, report, true);
}

/**
 * Write a feature.json, creating the directory if needed.
 *
 * @param {string} cwd - Project root
 * @param {FeatureJson} feature
 * @param {string} [featuresDir]
 * @param {{validate?: boolean, allowForwardRefs?: boolean}} [opts] - Write-time
 *   validation (COMP-MCP-VALIDATE-1). Validates by default; `validate: false`
 *   skips all guarding (migration/back-fill tooling only); `allowForwardRefs`
 *   permits a known-good forward-reference link target.
 */
export function writeFeature(cwd, feature, featuresDir = 'docs/features', opts = {}) {
  ownership(cwd).assert(feature.code);
  // Legacy writers cannot bypass qualified plan validation in an enrolled portfolio.
  const target = featuresBase(cwd, featuresDir);
  const base = existsSync(target) ? realpathSync(target) : resolve(target);
  for (let dir = base; dirname(dir) !== dir; dir = dirname(dir)) {
    const path = join(dir, '.compose', 'roadmap-portfolio.json');
    if (!existsSync(path)) continue;
    const portfolio=JSON.parse(readFileSync(path,'utf8'));
    if (portfolio.enrollment && resolveFeaturesPath(dir).toLowerCase() === base.toLowerCase())
      throw new Error('Enrolled roadmap. Use roadmap_preview and roadmap_apply.');
    for (const product of portfolio.products) {
      const records = product.projects?.map(p => p.records ?? 'docs/features/' + p.id) ?? ['docs/features'];
      if (records.some(folder => resolve(dir, product.root, folder).toLowerCase() === base.toLowerCase()))
        throw new Error('Portfolio records require the roadmap authority');
    }
  }
  if (opts.validate !== false) {
    assertValidLinkShape(feature);
    // Pass the on-disk version's links so existence is checked only for links
    // this write INTRODUCES (delta-aware) — a forced forward-ref persisted
    // earlier must not make later writes throw. Read prior only when there are
    // same-project targets to check (keeps the common write zero-I/O).
    const hasTargets = Array.isArray(feature.links)
      && feature.links.some((l) => l && l.kind !== 'external' && typeof l.to_code === 'string');
    const priorLinks = hasTargets ? (readFeature(cwd, feature.code, featuresDir)?.links) : undefined;
    assertLinkTargetsExist(cwd, feature, { allowForwardRefs: opts.allowForwardRefs, priorLinks });
  }
  const dir = join(featuresBase(cwd, featuresDir), feature.code);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'feature.json');
  feature.updated = new Date().toISOString().slice(0, 10);
  // Atomic write: temp + rename so a crash mid-write can't leave a half-written
  // feature.json (a bulk reconcile may touch many features). Mirrors
  // VisionWriter._atomicWrite / LocalFileProvider.putChangelog.
  const tmp = `${path}.tmp.${process.pid}`;
  try {
    writeFileSync(tmp, JSON.stringify(feature, null, 2) + '\n');
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch { /* tmp may not exist */ }
    throw err;
  }
}

// Sentinel for absent / non-numeric positions: sorts them after any real
// position while keeping the comparator total (tie-broken by code).
const POSITION_SENTINEL = Number.MAX_SAFE_INTEGER;

/**
 * Numeric sort key for a feature/item position. Tolerant of ranged strings
 * (`"141–144"` → 141) and absent/garbage values (→ sentinel). Never returns NaN.
 *
 * @param {number|string|null|undefined} position
 * @returns {number}
 */
export function positionSortKey(position) {
  if (typeof position === 'number') {
    return Number.isFinite(position) ? position : POSITION_SENTINEL;
  }
  if (position == null) return POSITION_SENTINEL;
  // Leading integer only: ranged positions ("92–95") begin with their start
  // value; anything not starting with digits (after optional whitespace) is
  // malformed and sorts to the sentinel rather than being coerced to a digit
  // run from the middle of the string.
  const m = String(position).match(/^\s*(\d+)/);
  return m ? parseInt(m[1], 10) : POSITION_SENTINEL;
}

/**
 * List all feature.json files in the features directory.
 *
 * @param {string} cwd - Project root
 * @param {string} [featuresDir]
 * @returns {FeatureJson[]}
 */
export function listFeatures(cwd, featuresDir = 'docs/features', report = warnRecord) {
  const target = featuresBase(cwd, featuresDir);
  if (!existsSync(target)) return [];
  const dir = scopedSource(cwd, target, { external: isAbsolute(featuresDir) });

  const features = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const record = readRecord(dir, entry.name, report);
    if (record) features.push(record);
  }

  // Sort by phase, then position, then code. The position key is range-tolerant:
  // ranged positions like "141–144" (from the historical-row migration) parse to
  // their leading integer; non-numeric / absent positions fall to a sentinel and
  // tie-break by code. This guarantees a deterministic total order — a NaN return
  // from subtracting string positions would make the sort (and therefore regen
  // order) non-deterministic and break the roundtrip fixed point.
  features.sort((a, b) => {
    if (a.phase !== b.phase) return (a.phase ?? '').localeCompare(b.phase ?? '');
    const pa = positionSortKey(a.position);
    const pb = positionSortKey(b.position);
    if (pa !== pb) return pa - pb;
    return a.code.localeCompare(b.code);
  });

  return features;
}

/**
 * Update a feature's status (and optionally other fields).
 *
 * @param {string} cwd
 * @param {string} code
 * @param {Partial<FeatureJson>} updates
 * @param {string} [featuresDir]
 * @returns {FeatureJson|null} - Updated feature, or null if not found
 */
export function updateFeature(cwd, code, updates, featuresDir = 'docs/features') {
  const feature = readFeature(cwd, code, featuresDir);
  if (!feature) return null;
  Object.assign(feature, updates);
  writeFeature(cwd, feature, featuresDir);
  return feature;
}


// Rendering, CLI filtering and the SmartMemory mirror require a status. Keep
// receipt-only records available to the shared completion history reader.
export function listRoadmapFeatures(cwd, featuresDir, report = warnRecord) {
  return listFeatures(cwd, featuresDir, report).filter(record => {
    if (record.status) return true;
    report({ code: record.code, reason: 'missing-status' });
    return false;
  });
}
