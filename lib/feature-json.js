import { legacyAccess } from './roadmap-reader/legacy-access.js';
/**
 * feature-json.js — Read, write, and list feature.json files.
 *
 * Each feature lives at docs/features/<CODE>/feature.json.
 * feature.json is the machine-readable source of truth.
 * ROADMAP.md is generated from these files.
 */

import { scopedSource } from './roadmap-reader/scope.js';
import { readFileSync, existsSync, lstatSync, mkdirSync, realpathSync } from 'fs';
import { replaceFile } from './replace-file.js';
import { localDay } from './local-day.js';
import { join, basename, isAbsolute, relative } from 'path';
import { readdirSync } from 'fs';
import { assertValidLinkShape, assertLinkTargetsExist } from './feature-write-guard.js';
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

// Resolve a configured folder once, including links to a shared documents
// repository and platform aliases of the project root. The physical folder
// must still pass the workspace check. Individual records cannot be links.
function scopedFeatures(cwd, target, featuresDir) {
  const external = isAbsolute(featuresDir);
  return scopedSource(cwd, external ? realpathSync(target) : target, { external });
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

function warnRecord({code,reason,detail}) {
  console.warn('Feature record ' + code + (detail ? ' is left out: ' + detail : ': ' + reason));
}

/**
 * Why a parsed feature.json is left out of every list, or null when it is usable.
 * Names the field only: never its value, the file contents or an absolute path.
 */
function recordFault(value, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'feature.json is not a JSON object';
  if (!Object.hasOwn(value, 'code')) return 'field "code" is missing';
  if (value.code !== code) return 'field "code" does not match the folder name';
  // Historical receipts can exist before a feature acquires a roadmap status.
  if (!Object.hasOwn(value, 'status')) return Array.isArray(value.completions) ? null : 'field "status" is missing';
  if (typeof value.status !== 'string') return 'field "status" is not text';
  return value.status.trim() ? null : 'field "status" is empty';
}

function parseRecord(file) {
  let text;
  try { text = readFileSync(file, 'utf-8'); } catch { return { fault: 'feature.json cannot be opened' }; }
  try { return { value: JSON.parse(text) }; } catch { return { fault: 'feature.json is not valid JSON' }; }
}

/** True only when there is no such file. A file or folder that cannot be looked at is not absent. */
function isAbsent(file) {
  try { lstatSync(file); return false; } catch (error) { return error.code === 'ENOENT' || error.code === 'ENOTDIR'; }
}

/** The fault of one folder's feature.json for `compose validate`. Null when there is no file or it is usable. */
export function featureRecordFault(featuresPath, code) {
  const file = join(featuresPath, code, 'feature.json');
  if (isAbsent(file)) return null;
  try {
    scopedSource(featuresPath, file);
  } catch {
    return 'feature.json cannot be opened within the project';
  }
  const { value, fault } = parseRecord(file);
  return fault ?? recordFault(value, code);
}

/**
 * There is a feature.json and nobody can read it. That is not "no record": it can hold text that has no other copy, so nothing
 * is written over it and nothing is started on it (C9-G12-7).
 */
export class UnreadableRecord extends Error {
  constructor(words) {
    super(words);
    this.name = 'UnreadableRecord';
    this.code = 'FEATURE_RECORD_UNREADABLE';
    this.status = 409;
  }
}

/** Which file cannot be read and why, or null when there is none or it is usable. */
export function unreadableRecord(cwd, code, featuresDir = 'docs/features') {
  const base = featuresBase(cwd, featuresDir);
  const fault = featureRecordFault(base, code);
  if (!fault) return null;
  const full = join(base, code, 'feature.json'), inside = relative(cwd, full);
  const file = inside.startsWith('..') || isAbsolute(inside) || cwd === '/' ? full : inside;
  return fault.startsWith('feature.json ') ? file + fault.slice('feature.json'.length) : `${file} cannot be used: ${fault}`;
}

/** What to do about it, the same everywhere. */
export const REPAIR_RECORD = 'Repair the file, or put back an earlier version of it. It was left as it is.';

function receiptPaths(value) {
  const files = value.filesChanged ?? [];
  const statusOK = !Object.hasOwn(value, 'status') || (typeof value.status === 'string' && value.status.trim());
  return statusOK && Array.isArray(files) && files.every(path => typeof path === 'string' && path.trim()) &&
    (Object.hasOwn(value, 'status') || Array.isArray(value.completions) || Array.isArray(value.filesChanged)) ? files : null;
}

function readRecord(dir, code, report, changesOnly = false) {
  const file = join(dir, code, 'feature.json');
  if (isAbsent(file)) return null;
  if (existsSync(file)) scopedSource(dir, file);
  const { value, fault } = parseRecord(file);
  if (changesOnly && value?.code === code) {
    const paths = receiptPaths(value);
    if (paths) return paths;
    report({code, reason:'unreadable-record', detail:'the change receipt has a wrong "status", "filesChanged" or "completions" field'});
    return null;
  }
  const detail = fault ?? recordFault(value, code);
  if (!detail) return value;
  // `unread`: nothing is known about the record. `named`: the code inside it, when that differs from the folder.
  // Both are for the write refusal only. Not enumerable, because readers pass the report on and `named` is a file value.
  report(Object.defineProperties({code, reason:'unreadable-record', detail},
    { unread: { value: Boolean(fault) }, named: { value: value?.code } }));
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
  const base = scopedFeatures(cwd, target, featuresDir);
  return readRecord(base, code, report);
}

// QA may inspect a file-change receipt from before a status was assigned.
// Only the paths are returned. A receipt cannot create a roadmap feature.
export function readFeatureChanges(cwd, code, featuresDir = 'docs/features', report = warnRecord) {
  const target = featuresBase(cwd, featuresDir);
  if (!existsSync(target)) return null;
  const base = scopedFeatures(cwd, target, featuresDir);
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
 * @throws {UnreadableRecord} the file is there and cannot be read. `readRaw: true` = the caller read that very file itself and
 *   writes it back changed (state migrations).
 */
export function writeFeature(cwd, feature, featuresDir = 'docs/features', opts = {}) {
  // Legacy writers cannot bypass qualified plan validation in an enrolled portfolio.
  const target = featuresBase(cwd, featuresDir);
  const access = legacyAccess(cwd === '/' ? [target] : [cwd, target]);
  access.assert(feature.code);
  access.check(join(target, feature.code, 'feature.json'));
  const unreadable = opts.readRaw ? null : unreadableRecord(cwd, feature.code, featuresDir);
  if (unreadable) throw new UnreadableRecord(`The record of ${feature.code} was not written: ${unreadable}. ${REPAIR_RECORD}`);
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
  if (feature.status && !feature.level && isAbsent(path) && allLevelled(cwd, featuresDir)) feature = asLevelled(feature);
  feature.updated = localDay();
  // A crash mid-write can't leave a half-written feature.json (a bulk reconcile may touch many features).
  replaceFile(path, JSON.stringify(feature, null, 2) + '\n');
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

// Sort by phase, then position, then code. The position key is range-tolerant:
// ranged positions like "141–144" (from the historical-row migration) parse to
// their leading integer; non-numeric / absent positions fall to a sentinel and
// tie-break by code. This guarantees a deterministic total order — a NaN return
// from subtracting string positions would make the sort (and therefore regen
// order) non-deterministic and break the roundtrip fixed point.
export function byRoadmapOrder(a, b) {
  if (a.phase !== b.phase) return (a.phase ?? '').localeCompare(b.phase ?? '');
  const pa = positionSortKey(a.position);
  const pb = positionSortKey(b.position);
  if (pa !== pb) return pa - pb;
  return a.code.localeCompare(b.code);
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
  const dir = scopedFeatures(cwd, target, featuresDir);

  const features = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const record = readRecord(dir, entry.name, report);
    if (record) features.push(record);
  }

  features.sort(byRoadmapOrder);

  return features;
}

/** A record with a level has no phase. The phase somebody typed stays as a tag. */
function asLevelled({ phase, ...rest }) {
  const tags = [...new Set([...(rest.tags ?? []), ...(!phase || phase === 'Backlog' ? [] : [phase])])];
  return { ...rest, level: 'feature', links: rest.links ?? [], ...(tags.length && { tags }) };
}

/** Every record here has a level. A new one without a level would take the groups away from the whole roadmap (C6-D-1). */
export function allLevelled(cwd, featuresDir) {
  const records = listFeatures(cwd, featuresDir, () => {});
  return records.length > 0 && records.every((row) => row.level);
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
