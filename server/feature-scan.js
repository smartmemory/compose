/**
 * feature-scan.js — Scan feature folders and seed vision store.
 *
 * Scans docs/features/ (or custom path from config) and builds rich feature
 * records from the artifacts found:
 *   - Status parsed from design.md / plan.md / report.md frontmatter
 *   - Description from first non-heading paragraph
 *   - Artifact completeness assessment (confidence score)
 *   - Related features extracted from document cross-references
 *   - Sub-package detection (top-level dirs with README.md)
 *
 * Routes: GET /api/features/scan, POST /api/features/seed.
 */

import fs from 'node:fs';
import path from 'node:path';

import { itemCode, recordOf } from '../lib/item-record.js';
import { designMetadata, followText, recordFieldsOf } from './item-sources.js';
import { enrolledFeatures } from '../lib/roadmap-reader/enrolled-feature.js';
import { parse as parseYaml } from 'yaml';
import { getTargetRoot, loadProjectConfig, resolveProjectPath } from './project-root.js';
import { moduleOwnedCodes } from './project-model.js';
import { sendWriteError } from './vision-store.js';
import { readDocument } from '../lib/key-files.js';
import { replaceFile } from '../lib/replace-file.js';
import { relForDisplay, resolveFeaturesPath } from '../lib/project-paths.js';
import { VISION_STATUS_MAP, featureStatusToVisionStatus } from '../lib/status-projection.js';
import { narrativeStatusMap } from '../lib/status-source.js';
import { VERIFIED_BY } from './completion-projection.js';
import { assertValidLinkShape } from '../lib/feature-write-guard.js';
import { depsToEdges } from '../lib/roadmap-graph/model.js';
import { localDay } from '../lib/local-day.js';
import { isDesignNameLine } from '../lib/design-version.js';

// ---------------------------------------------------------------------------
// Metadata extraction
// ---------------------------------------------------------------------------

const STATUS_RE = /^\*\*Status:\*\*\s*(.+)$/im;
const DATE_RE = /^\*\*Date:\*\*\s*(.+)$/im;
const FEATURE_ID_RE = /^\*\*Feature\s*ID:\*\*\s*`?([^`\n]+)`?/im;
const RELATED_DOC_RE = /\[.*?\]\(\.\.\/([\w-]+)\//g;
// Match `**Predecessor:** CODE` and `**Successor:** CODE` lines in design docs.
// Captures the feature code (CODE_RE-shaped) optionally with parenthetical
// suffix like `COMP-WORKSPACE-{VISION,SESSIONS}` — we only take the bare code.
const PREDECESSOR_RE = /^\*\*Predecessor:\*\*\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/gim;
const SUCCESSOR_RE   = /^\*\*Successor:\*\*\s*([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)\b/gim;

/**
 * Parse markdown frontmatter-style metadata from a file.
 * Looks for **Key:** Value patterns in the first 30 lines.
 */
function parseMetadata(content) {
  const meta = {};
  const statusMatch = content.match(STATUS_RE);
  if (statusMatch) meta.status = statusMatch[1].trim();

  const dateMatch = content.match(DATE_RE);
  if (dateMatch) meta.date = dateMatch[1].trim();

  const idMatch = content.match(FEATURE_ID_RE);
  if (idMatch) meta.featureId = idMatch[1].trim();

  return meta;
}

/**
 * Extract related feature codes from markdown cross-references.
 * Matches patterns like [text](../FEATURE-CODE/file.md)
 */
function parseRelatedFeatures(content) {
  const related = new Set();
  let match;
  const re = new RegExp(RELATED_DOC_RE.source, 'g');
  while ((match = re.exec(content)) !== null) {
    related.add(match[1]);
  }
  return [...related];
}

// Returns { predecessors: string[], successors: string[] } from `**Predecessor:**`
// and `**Successor:**` lines in design.md prose.
function parseSequenceRefs(content) {
  const predecessors = new Set();
  const successors = new Set();
  let m;
  const pre = new RegExp(PREDECESSOR_RE.source, 'gim');
  while ((m = pre.exec(content)) !== null) predecessors.add(m[1]);
  const suc = new RegExp(SUCCESSOR_RE.source, 'gim');
  while ((m = suc.exec(content)) !== null) successors.add(m[1]);
  return { predecessors: [...predecessors], successors: [...successors] };
}

/**
 * Map free-text status strings to vision store status keys.
 */
function normalizeStatus(raw) {
  if (!raw) return null;
  const lower = raw.toLowerCase().replace(/[^a-z_\s]/g, '').trim();
  if (lower.includes('complete') || lower.includes('done') || lower.includes('shipped')) return 'complete';
  if (lower.includes('in progress') || lower.includes('in_progress') || lower.includes('active')) return 'in_progress';
  if (lower.includes('partial')) return 'in_progress';
  if (lower.includes('blocked')) return 'blocked';
  if (lower.includes('parked') || lower.includes('paused')) return 'parked';
  if (lower.includes('killed') || lower.includes('cancelled') || lower.includes('superseded')) return 'killed';
  if (lower.includes('review')) return 'review';
  if (lower.includes('ready')) return 'ready';
  return null;
}

/**
 * Infer lifecycle phase from which artifacts exist.
 */
function inferPhase(artifacts) {
  if (artifacts.includes('report.md')) return 'verification';
  if (artifacts.includes('plan.md')) return 'planning';
  if (artifacts.includes('blueprint.md')) return 'planning';
  if (artifacts.includes('architecture.md')) return 'specification';
  if (artifacts.includes('prd.md')) return 'specification';
  if (artifacts.includes('design.md')) return 'planning';
  return 'vision';
}

/**
 * Compute a 0–3 confidence score based on artifact completeness.
 *   0 = no artifacts, 1 = some exist, 2 = key artifacts present, 3 = full set
 */
function computeConfidence(artifacts) {
  if (artifacts.length === 0) return 0;
  const key = ['design.md', 'plan.md'];
  const hasKey = key.filter(k => artifacts.includes(k)).length;
  if (artifacts.length >= 4 && hasKey === 2) return 3;
  if (hasKey >= 1 && artifacts.length >= 2) return 2;
  return 1;
}

// ---------------------------------------------------------------------------
// Scan
// ---------------------------------------------------------------------------

/**
 * Scan feature folders and return structured feature data.
 *
 * Each subdirectory of the features path is a feature. Reads metadata from
 * design.md, plan.md, report.md. Detects relationships from cross-references.
 *
 * @param {string} [featuresDir] — absolute path to features directory
 * @param {Set<string>} [only] — read these folders and no other
 * @returns {Array<Feature>}
 */
export function scanFeatures(featuresDir, only) {
  const dir = featuresDir || resolveProjectPath('features');
  if (!fs.existsSync(dir)) return [];

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const features = [];
  // COMP-STATUS-SOURCE-READERS-1: under status_source=narrative the ROADMAP.md text status governs a feature.json code.
  // A caller may scan an explicit project's feature directory before that
  // workspace is active. Never substitute the open workspace's enrollment.
  const root = (featuresDir && [path.dirname(dir), path.dirname(path.dirname(dir))].find(candidate =>
    fs.existsSync(path.join(candidate, '.compose', 'compose.json')) && resolveFeaturesPath(candidate) === path.resolve(dir))) || getTargetRoot();
  const textStatus = narrativeStatusMap(root);
  // An enrolled project keeps its records in the shared roadmap: that record governs its folder, whatever the folder holds.
  const roadmap = enrolledFeatures(root);

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || (only && !only.has(entry.name))) continue;
    const featureDir = path.join(dir, entry.name);
    const feature = {
      name: entry.name,
      description: '',
      status: null,
      date: null,
      phase: 'planning',
      confidence: 0,
      artifacts: [],
      relatedFeatures: [],
      predecessors: [],
      successors: [],
      group: null,  // explicit group from feature.json overrides derivation
      priority: null, // track/priority from design.md frontmatter (COMP-ROADMAP-GRAPH-2)
      deps: null,   // { depends_on?, blocks?, concurrent_with? } from deps.yaml
      hasFeatureJson: false, // feature.json present = a managed feature (canon)
    };

    // Read feature.json if present — supplies optional explicit `group`,
    // and may override description/status if more authoritative than the docs.
    try {
      const specPath = path.join(featureDir, 'feature.json');
      const shared = roadmap.enrolled ? roadmap.byCode.get(entry.name) : null;
      if (shared || roadmap.fault || fs.existsSync(specPath)) {
        feature.hasFeatureJson = true;
        feature.featureJsonUnreadable = true; // cleared once the parse succeeds
        if (roadmap.fault) throw new Error(roadmap.fault);
        const spec = shared ?? JSON.parse(readDocument(specPath));
        feature.featureJsonUnreadable = false;
        feature.record = recordOf(spec);
        if (!shared) feature.recordFields = recordFieldsOf(spec);
        if (typeof spec.group === 'string' && spec.group.trim()) {
          feature.group = spec.group.trim();
        }
        // feature.json is canon for status. Set it first (highest precedence) so
        // the design.md prose loop below cannot override it — the vision store
        // is a managed projection of feature.json, not a thing that drifts from
        // it (COMP-ROADMAP-GRAPH-2: kills the feature.json/cockpit status de-sync).
        const govern = (!shared && textStatus.get(spec.code || entry.name)) || spec.status;
        if (typeof govern === 'string' && govern.trim()) {
          feature.status = normalizeStatus(govern);
          feature.canonicalStatus = govern.trim().toUpperCase();
        }
      }
    } catch { /* ignore malformed feature.json */ }

    // COMP-ROADMAP-GRAPH-2 (S3): absorb the static collector's edge + track
    // metadata so a seeded store renders the same canonical graph.
    // deps.yaml -> typed dependency edges.
    try {
      const depsPath = path.join(featureDir, 'deps.yaml');
      if (fs.existsSync(depsPath)) {
        const deps = parseYaml(readDocument(depsPath)) || {};
        if (deps && typeof deps === 'object' && !Array.isArray(deps)) feature.deps = deps;
      }
    } catch { /* unparseable deps.yaml — skip edges for this feature */ }

    const { track, priority } = designMetadata(featureDir);
    if (track) feature.group = track;
    if (priority) feature.priority = priority;

    // List artifacts
    try {
      feature.artifacts = fs.readdirSync(featureDir)
        .filter(f => f.endsWith('.md'))
        .sort();
    } catch { /* skip */ }

    // Read metadata from docs in priority order
    const docPriority = ['design.md', 'spec.md', 'plan.md', 'report.md', 'prd.md'];
    let gotDescription = false;
    const allRelated = new Set();

    for (const docFile of docPriority) {
      const filePath = path.join(featureDir, docFile);
      if (!fs.existsSync(filePath)) continue;

      try {
        const raw = readDocument(filePath);
        const meta = parseMetadata(raw);

        // First status found wins
        if (!feature.status && meta.status) {
          feature.status = normalizeStatus(meta.status);
        }
        if (!feature.date && meta.date) {
          feature.date = meta.date;
        }

        // Description: first non-heading paragraph from first available doc
        if (!gotDescription) {
          const lines = raw.split('\n');
          const descLines = [];
          let pastHeading = false;
          for (const line of lines) {
            const trimmed = line.trim();
            // Skip metadata lines like **Status:** etc.
            if (trimmed.startsWith('**') && trimmed.includes(':**')) continue;
            if (trimmed.startsWith('---')) continue;
            if (trimmed.startsWith('>') || isDesignNameLine(trimmed)) continue;
            if (!pastHeading && trimmed.startsWith('#')) { pastHeading = true; continue; }
            if (pastHeading && trimmed) { descLines.push(trimmed); }
            if (descLines.length >= 3) break;
          }
          if (descLines.length) {
            feature.description = descLines.join(' ');
            gotDescription = true;
          }
        }

        // Collect related features
        for (const rel of parseRelatedFeatures(raw)) {
          allRelated.add(rel);
        }
        // Collect sequence refs (predecessor → this → successor) — only design.md
        // is authoritative; other docs may inherit copy-paste headers.
        if (docFile === 'design.md') {
          const seq = parseSequenceRefs(raw);
          for (const code of seq.predecessors) feature.predecessors.push(code);
          for (const code of seq.successors) feature.successors.push(code);
        }
      } catch { /* skip */ }
    }

    // A plain record has room for both a description and a separate heading.
    if (typeof feature.recordFields?.description === 'string') feature.description = feature.recordFields.description;

    // Remove self-references
    allRelated.delete(feature.name);
    feature.relatedFeatures = [...allRelated];
    feature.predecessors = [...new Set(feature.predecessors.filter(c => c !== feature.name))];
    feature.successors = [...new Set(feature.successors.filter(c => c !== feature.name))];

    // Infer phase from artifacts
    feature.phase = inferPhase(feature.artifacts);

    // Compute confidence from artifact completeness
    feature.confidence = computeConfidence(feature.artifacts);

    // Default status if none found in docs
    if (!feature.status) {
      // If there's a report.md, likely complete
      if (feature.artifacts.includes('report.md')) feature.status = 'complete';
      else feature.status = 'planned';
    }

    features.push(feature);
  }

  return features;
}

/**
 * Scan top-level directories that look like sub-packages.
 * A sub-package has a README.md or setup.py/pyproject.toml at its root.
 */
export function scanSubPackages() {
  const root = getTargetRoot();
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const packages = [];
  const markers = ['README.md', 'pyproject.toml', 'setup.py', 'package.json', 'Cargo.toml', 'go.mod'];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'docs') continue;

    const dirPath = path.join(root, entry.name);
    const hasMarker = markers.some(m => fs.existsSync(path.join(dirPath, m)));
    if (!hasMarker) continue;

    const pkg = { name: entry.name, type: 'package' };

    // Try to read description from README
    const readmePath = path.join(dirPath, 'README.md');
    if (fs.existsSync(readmePath)) {
      try {
        const raw = readDocument(readmePath);
        const lines = raw.split('\n');
        let pastHeading = false;
        for (const line of lines) {
          if (!pastHeading && line.startsWith('#')) { pastHeading = true; continue; }
          if (pastHeading && line.trim()) {
            pkg.description = line.trim().substring(0, 200);
            break;
          }
        }
      } catch { /* skip */ }
    }

    packages.push(pkg);
  }

  return packages;
}

// ---------------------------------------------------------------------------
// Feature.json write-back
// ---------------------------------------------------------------------------

/**
 * Resolve a feature directory for a vision item.
 *
 * Tries lifecycle.featureCode, item.featureCode, then item.title (since the
 * feature directory name equals the feature code, and items seeded from
 * scanFeatures use feature.name === feature code as the title).
 *
 * @returns {string|null} absolute path to docs/features/<code>, or null.
 */
function resolveFeatureDir(item, featuresDir) {
  if (!item) return null;
  const dir = featuresDir || resolveProjectPath('features');
  const candidates = [
    item.lifecycle?.featureCode,
    item.featureCode,
    item.title,
  ].filter(Boolean);
  for (const code of candidates) {
    const p = path.join(dir, code);
    try {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return p;
    } catch { /* skip */ }
  }
  return null;
}

/**
 * Persist a new `group` value to docs/features/<code>/feature.json.
 *
 * Reads the existing feature.json, sets `spec.group = newGroup` (or removes
 * the field if `newGroup` is null/empty), and writes atomically via temp +
 * rename. Errors are logged but non-fatal — items without a backing
 * feature.json simply skip silently.
 *
 * @param {object} item — vision item (must have lifecycle.featureCode or
 *                       featureCode or title that matches a feature dir name)
 * @param {string|null} newGroup — new group value (empty string / null to clear)
 * @param {string} [featuresDir] — override features dir (test only)
 * @returns {boolean} true if file was written, false if skipped.
 */
export function writeFeatureGroupToDisk(item, newGroup, featuresDir) {
  const featureDir = resolveFeatureDir(item, featuresDir);
  if (!featureDir) {
    if (process.env.DEBUG) {
      console.debug(`[feature-scan] writeFeatureGroupToDisk: no feature dir for item ${item?.id || '?'} (${item?.title || ''})`);
    }
    return false;
  }
  const specPath = path.join(featureDir, 'feature.json');
  if (!fs.existsSync(specPath)) {
    if (process.env.DEBUG) {
      console.debug(`[feature-scan] writeFeatureGroupToDisk: no feature.json at ${specPath}`);
    }
    return false;
  }

  let spec;
  try {
    spec = JSON.parse(readDocument(specPath));
  } catch (err) {
    console.warn(`[feature-scan] writeFeatureGroupToDisk: malformed feature.json at ${specPath}: ${err.message}`);
    return false;
  }

  const normalized = (typeof newGroup === 'string' && newGroup.trim()) ? newGroup.trim() : null;
  const current = (typeof spec.group === 'string' && spec.group.trim()) ? spec.group.trim() : null;
  if (normalized === current) {
    return false; // idempotent: nothing to do
  }

  if (normalized === null) {
    delete spec.group;
  } else {
    spec.group = normalized;
  }
  // Bump updated date if the field exists
  if ('updated' in spec) {
    spec.updated = localDay();
  }

  // COMP-MCP-VALIDATE-1: never persist a malformed link shape via the vision
  // route. Existence (DANGLING) is intentionally NOT checked here: this path
  // only mutates `group`, so it cannot introduce a new dangling link, and
  // re-validating existence would wrongly block a group rename on a feature that
  // already carries a (possibly legitimately forced) forward-ref.
  try {
    assertValidLinkShape(spec);
  } catch (err) {
    console.warn(`[feature-scan] writeFeatureGroupToDisk: invalid feature.json at ${specPath}, not writing: ${err.message}`);
    return false;
  }

  try {
    replaceFile(specPath, JSON.stringify(spec, null, 2) + '\n');
    return true;
  } catch (err) {
    console.warn(`[feature-scan] writeFeatureGroupToDisk: failed to write ${specPath}: ${err.message}`);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

/**
 * Upsert feature folders into the vision store.
 * Now uses parsed status, confidence, phase, and creates connections
 * for related features.
 *
 * @param {Array} features — result of scanFeatures()
 * @param {object} store — VisionStore instance
 * @returns {{ features: number, updated: number, connections: number }}
 */
/**
 * The synchronous startup tier for a scanned `complete` feature (§2.3b).
 * @returns {{status:string, completion_projection?:object}}
 */
function seedCompletionTier(feature) {
  if (feature.canonicalStatus === 'COMPLETE') {
    return {
      status: 'complete',
      completion_projection: { verified_by: VERIFIED_BY.CANONICAL, at: new Date().toISOString(), source: 'startup-scan' },
    };
  }
  if (!feature.hasFeatureJson) {
    // No feature.json at all: the scanner inferred completion from documents
    // (report.md present, design.md prose). Weakest tier — and the ONLY case
    // that gets it. This is what "unmanaged" means (§2.3b round 5).
    return {
      status: 'complete',
      completion_projection: { verified_by: VERIFIED_BY.DOCUMENT, at: new Date().toISOString(), source: 'startup-scan' },
    };
  }
  // A feature.json exists and does not say COMPLETE — malformed, or valid with
  // no status while the documents claim completion. Canon wins: a managed
  // feature is never seeded complete on document evidence (Codex r1 #4).
  if (feature.featureJsonUnreadable) return { status: 'planned' };
  return { status: featureStatusToVisionStatus(feature.canonicalStatus) || 'planned' };
}

/**
 * Whether the status of the item stands beside what was scanned now (C6-D-4). An item says more than its record ("in review" is
 * in progress there), so it stands while the record says the same. Without a record it stands until the documents change their word.
 * A build that failed or was turned down puts its record back to planned and leaves the item blocked or killed (C9-G04-3): that
 * stands until the record says something else than planned, or was itself the one that said blocked or killed.
 */
function stillHolds(feature, item) {
  if (feature.featureJsonUnreadable) return true; // it says nothing now
  if (!feature.hasFeatureJson) return item.scannedStatus === feature.status;
  const said = featureStatusToVisionStatus(feature.canonicalStatus);
  if (said === 'planned' && ['blocked', 'killed'].includes(item.status)) return item.scannedStatus !== item.status;
  return said !== null && featureStatusToVisionStatus(VISION_STATUS_MAP[item.status]) === said;
}

/** What the record said at this scan, or the documents of a folder without one. */
const scannedWord = (feature) => (feature.hasFeatureJson ? featureStatusToVisionStatus(feature.canonicalStatus) : feature.status);

/** What a scanned status changes on an item that is already there. */
function statusUpdates(feature, featureItem) {
  const updates = {};
  // A complete item is RE-VERIFIED on every scan, not only when its status
  // differs (Codex r1 #5, r2 #2): an item stamped when canon was valid must
  // be downgraded if canon is later corrupted or loses its status, and an
  // item complete before tiers existed must gain its stamp.
  if (feature.status === 'complete' && featureItem.status === 'complete') {
    const projected = seedCompletionTier(feature);
    if (projected.status !== 'complete') {
      updates.status = projected.status;
      updates.completion_projection = null;
    } else if (!featureItem.completion_projection
        || featureItem.completion_projection.verified_by !== projected.completion_projection.verified_by) {
      updates.completion_projection = projected.completion_projection;
    }
  }
  if (feature.status && feature.status !== featureItem.status && !stillHolds(feature, featureItem)) {
    if (feature.status === 'complete') {
      const projected = seedCompletionTier(feature);
      if (projected.status === 'complete') {
        updates.status = 'complete';
        updates.completion_projection = projected.completion_projection;
      } else if (projected.status !== featureItem.status) {
        updates.status = projected.status;
      }
    } else {
      updates.status = feature.status;
      // Leaving complete for any recognized status: the stamp is a claim
      // about a completion that canon no longer records (Codex r3).
      if (featureItem.completion_projection) updates.completion_projection = null;
    }
  }
  return updates;
}

/** store -> the record status each item was last compared with. */
const lastSaid = new WeakMap();

/**
 * Bring the items of an enrolled project to what its shared roadmap says (C6-D-8). An item is compared when it is new here or
 * its record moved: between two moves it keeps what a person or a build set on it. True when an item changed.
 */
export function followRoadmap(store, { root = getTargetRoot(), all = false } = {}) {
  if (store.readOnly || store.loadError) return false;
  const items = [...store.items.values()].filter(itemCode);
  if (!items.length) return false;
  const { enrolled, byCode } = enrolledFeatures(root);
  if (!enrolled) return false;
  if (!lastSaid.has(store)) lastSaid.set(store, new Map());
  const said = lastSaid.get(store);
  let changed = false;
  store.derived(() => {
    for (const item of items) {
      const row = byCode.get(itemCode(item));
      if (!row) continue;
      const record = recordOf(row);
      const sameStatus = !all && said.get(item.id) === row.status;
      const sameRecord = item.record?.title === record.title && item.record?.priority === record.priority;
      if (sameStatus && sameRecord) continue;
      said.set(item.id, row.status);
      const feature = { hasFeatureJson: true, canonicalStatus: row.status, status: featureStatusToVisionStatus(row.status) };
      const updates = sameStatus ? {} : statusUpdates(feature, item);
      if (Object.keys(updates).length) { store.updateItem(item.id, updates); changed = true; }
      if (!sameRecord) changed = true;
      store.setItemRecord(item.id, record, feature.status);
    }
  });
  return changed;
}

/**
 * The folders of the open project that hold a feature's record, each with the stamp of that file: a rewritten one has another.
 * Where the roadmap text keeps the status, its word is part of the stamp: a changed word is a changed record.
 */
export function recordStamps() {
  const said = narrativeStatusMap(getTargetRoot());
  const dir = resolveProjectPath('features');
  const stamps = new Map();
  if (!fs.existsSync(dir)) return stamps;
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const file = fs.statSync(path.join(dir, name, 'feature.json'), { throwIfNoEntry: false });
    if (file) stamps.set(name, [file.ino, file.mtimeMs, file.size, said.get(name) ?? ''].join(':'));
  }
  return stamps;
}

/**
 * Bring the items of an ordinary project to the records that changed while the server runs, whoever moved it (a shared
 * roadmap has followRoadmap). An item that says the same already keeps what stands on it. True when an item changed.
 */
export function followRecords(features, store, prior = new Map()) {
  if (!features.length || enrolledFeatures(getTargetRoot()).enrolled) return false;
  const owned = moduleOwnedCodes(getTargetRoot(), loadProjectConfig());
  let changed = false;
  store.derived(() => {
    for (const feature of features) {
      const item = owned.has(feature.name) ? null : store.getItemByFeatureCode(feature.name);
      if (!item) continue;
      const sameStatus = prior.has(feature.name) && prior.get(feature.name).status === feature.canonicalStatus;
      const updates = sameStatus || item.status === feature.status ? {} : statusUpdates(feature, item);
      Object.assign(updates, followText(feature, item));
      if (Object.keys(updates).length) { store.updateItem(item.id, updates); changed = true; }
      if (JSON.stringify(feature.record ?? null) !== JSON.stringify(item.record ?? null)) changed = true;
      if (JSON.stringify(feature.recordFields ?? null) !== JSON.stringify(item.recordFields ?? null)) changed = true;
      store.setItemRecord(item.id, feature.record ?? null, scannedWord(feature), feature.recordFields);
    }
  });
  return changed;
}

export function seedFeatures(features, store) {
  const seeded = { features: 0, updated: 0, connections: 0, moduleOwned: 0 };
  const featureItemMap = new Map(); // featureCode → itemId
  const root = getTargetRoot();
  // COMP-COCKPIT-PROJECT-MODEL-1 Q1 (owner): a project root never seeds a code that one of its configured
  // module stores (`project.modules` in its compose.json) already holds. The module store is the truth, and the root's
  // drifted copies were deleted; without this the next rescan of the root folder would re-add them. The code's item is
  // neither created nor updated here (an existing one is left exactly as it is), and no edge is seeded to it.
  const owned = moduleOwnedCodes(root, loadProjectConfig());
  if (owned.size) {
    const before = features.length;
    features = features.filter((f) => !owned.has(f.name));
    seeded.moduleOwned = before - features.length;
  }
  const featuresBase = resolveProjectPath('features');
  // Root-relative for the in-root default (relForDisplay guarantees byte-identity
  // there); absolute when the features dir is relocated outside the workspace root.
  const artifactPath = (feature, a) => relForDisplay(root, path.join(featuresBase, feature.name, a));

  // First pass: create/update items
  for (const feature of features) {
    let featureItem = Array.from(store.items.values()).find(
      i => i.lifecycle?.featureCode === feature.name
    );

    if (!featureItem) {
      // COMP-COMPLETION-GATE slice 3 (AC-4d, AC-16a, AC-16b): startup seeding is
      // synchronous and pre-listen, so it does not consult the guard (§2.3b,
      // round 5). A `complete` status is projected through the same predicate
      // as every other transport — on canonical feature.json alone, stamped
      // `canonical-status-only`, or `document-derived` for an unmanaged folder
      // (no feature.json; the scanner inferred completion from report.md or doc
      // metadata). That is display state, never a completion compose vouches
      // for. A folder whose documents say complete but whose feature.json does
      // NOT is created as its feature.json says.
      const projected = feature.status === 'complete'
        ? seedCompletionTier(feature)
        : { status: feature.status || 'planned' };
      featureItem = store.createItem({
        type: 'feature',
        title: feature.name,
        description: feature.description || '',
        status: projected.status,
        phase: feature.phase || 'planning',
        confidence: feature.confidence,
        files: feature.artifacts.map(a => artifactPath(feature, a)),
        ...(feature.group ? { group: feature.group } : {}),
        ...(feature.priority ? { priority: feature.priority } : {}),
      });
      try {
        store.updateLifecycle(featureItem.id, { featureCode: feature.name, currentPhase: 'explore_design' });
      } catch { /* lifecycle method may not exist */ }
      if (projected.completion_projection) {
        store.updateItem(featureItem.id, { completion_projection: projected.completion_projection });
      }
      featureItem = store.items.get(featureItem.id);
      seeded.features++;
    } else if (featureItem.record && !feature.hasFeatureJson) {
      // The record is gone and the folder is still there: files that Git does not follow stay behind after a switch or a revert.
      // They say nothing new of the item, which is whole again when its record is back (C9-G12-6).
      featureItemMap.set(feature.name, featureItem.id);
      continue;
    } else {
      // Update with richer data if we have it
      const updates = followText(feature, featureItem, true);
      Object.assign(updates, statusUpdates(feature, featureItem));
      if (feature.confidence > (featureItem.confidence || 0)) {
        updates.confidence = feature.confidence;
      }
      const newFiles = feature.artifacts.map(a => artifactPath(feature, a));
      if (JSON.stringify(newFiles) !== JSON.stringify(featureItem.files || [])) {
        updates.files = newFiles;
      }
      if (feature.priority && feature.priority !== featureItem.priority) {
        updates.priority = feature.priority;
      }
      if (Object.keys(updates).length > 0) {
        store.updateItem(featureItem.id, updates);
        seeded.updated++;
      }
    }
    // An unreadable feature.json says nothing, so what was read before stays. A folder without one has no record.
    if (!feature.featureJsonUnreadable) store.setItemRecord(featureItem.id, feature.record ?? null, scannedWord(feature), feature.recordFields);

    featureItemMap.set(feature.name, featureItem.id);
  }

  // Second pass: create connections for related features (undirected informs)
  for (const feature of features) {
    const fromId = featureItemMap.get(feature.name);
    if (!fromId || !feature.relatedFeatures.length) continue;

    for (const relatedName of feature.relatedFeatures) {
      const toId = featureItemMap.get(relatedName);
      if (!toId) continue;

      // Check if connection already exists
      const exists = Array.from(store.connections.values()).some(
        c => (c.fromId === fromId && c.toId === toId) ||
             (c.fromId === toId && c.toId === fromId)
      );
      if (exists) continue;

      try {
        store.createConnection({ fromId, toId, type: 'informs', source: 'scan' });
        seeded.connections++;
      } catch { /* skip duplicate or invalid */ }
    }
  }

  // Third pass: directional sequence edges (predecessor → this → successor).
  // Mined from `**Predecessor:**` / `**Successor:**` lines in design.md.
  // Direction is meaningful: `informs` from earlier-shipping feature toward later.
  const addDirectional = (fromId, toId) => {
    if (!fromId || !toId || fromId === toId) return;
    const exists = Array.from(store.connections.values()).some(
      c => c.fromId === fromId && c.toId === toId
    );
    if (exists) return;
    try {
      store.createConnection({ fromId, toId, type: 'informs', source: 'scan' });
      seeded.connections++;
    } catch { /* skip */ }
  };
  for (const feature of features) {
    const thisId = featureItemMap.get(feature.name);
    if (!thisId) continue;
    for (const predCode of feature.predecessors) {
      addDirectional(featureItemMap.get(predCode), thisId);
    }
    for (const succCode of feature.successors) {
      addDirectional(thisId, featureItemMap.get(succCode));
    }
  }

  // Fourth pass (COMP-ROADMAP-GRAPH-2 S3a): deps.yaml dependency edges as typed
  // connections — `dep` -> blocks (directed), `concurrent` -> supports. The links
  // that came from deps.yaml are RECONCILED, not appended: when deps.yaml no
  // longer lists one, it leaves the store too. A link a person drew is theirs and
  // is never removed here. Endpoints that resolve to no local item
  // (external/missing) are skipped — buildGraph would drop their edges anyway.
  const DEP_EDGE_CONN_TYPE = { dep: 'blocks', concurrent: 'supports' };
  const STRUCTURAL_TYPES = new Set(['blocks', 'supports']);
  const managedIds = new Set(featureItemMap.values());
  const desiredStructural = new Set(); // `${fromId}|${toId}|${type}`
  for (const feature of features) {
    if (!feature.deps) continue;
    for (const edge of depsToEdges(feature.name, feature.deps)) {
      const fromId = featureItemMap.get(edge.from);
      const toId = featureItemMap.get(edge.to);
      const connType = DEP_EDGE_CONN_TYPE[edge.type];
      if (!fromId || !toId || !connType) continue;
      desiredStructural.add(`${fromId}|${toId}|${connType}`);
    }
  }
  const linkKey = (c) => `${c.fromId}|${c.toId}|${c.type}`;
  const removed = [];
  const kept = new Map(); // one link per from, to and type; a drawn one wins
  let marked = false;
  for (const c of Array.from(store.connections.values())) {
    if (!STRUCTURAL_TYPES.has(c.type)) continue;
    if (!managedIds.has(c.fromId) || !managedIds.has(c.toId)) continue;
    const key = linkKey(c);
    const listed = desiredStructural.has(key);
    // Links saved before `source` existed: one that deps.yaml lists came from
    // there. For any other nobody can tell, so it counts as drawn and stays.
    if (!c.source) { c.source = listed ? 'deps.yaml' : 'drawn'; marked = true; }
    if (!listed && c.source === 'deps.yaml') {
      removed.push(c);
      continue;
    }
    const twin = kept.get(key);
    if (!twin) { kept.set(key, c); continue; }
    if (c.source === 'drawn' && twin.source !== 'drawn') { twin.source = 'drawn'; marked = true; }
    store.deleteConnection(c.id);
  }
  if (marked) store.saveConnectionSources();
  if (removed.length) {
    const title = (id) => store.items.get(id)?.title ?? id;
    const names = removed.map(c => `"${title(c.fromId)}" ${c.type} "${title(c.toId)}"`);
    for (const c of removed) store.deleteConnection(c.id);
    console.log(`[vision] Removed ${removed.length} ${removed.length === 1 ? 'link' : 'links'} that deps.yaml no longer lists: ${names.join(', ')}`);
  }
  // Add any missing desired structural edges.
  for (const key of desiredStructural) {
    const [fromId, toId, connType] = key.split('|');
    const exists = Array.from(store.connections.values()).some(
      c => c.fromId === fromId && c.toId === toId && c.type === connType
    );
    if (exists) continue;
    try {
      store.createConnection({ fromId, toId, type: connType, source: 'deps.yaml' });
      seeded.connections++;
    } catch { /* skip invalid */ }
  }

  if (seeded.features || seeded.updated || seeded.connections) {
    console.log(`[vision] Feature scan: ${seeded.features} new, ${seeded.updated} updated, ${seeded.connections} connections`);
  }
  return seeded;
}

/**
 * Seed sub-packages as vision items (type: 'track').
 */
export function seedSubPackages(packages, store) {
  let created = 0;
  for (const pkg of packages) {
    // Check if already exists by title
    const exists = Array.from(store.items.values()).some(
      i => i.title === pkg.name && i.type === 'track'
    );
    if (exists) continue;

    store.createItem({
      type: 'track',
      title: pkg.name,
      description: pkg.description || '',
      status: 'in_progress',
      phase: 'implementation',
      confidence: 2,
    });
    created++;
  }
  if (created) console.log(`[vision] Sub-package scan: ${created} new`);
  return created;
}

/**
 * The folder of the open project that keeps an item: the scan reads it back, or a bug fix or plan has its files there. null when
 * there is none, or when another item already stands for that folder (a double can go).
 */
export function folderOfItem(item, store) {
  const root = getTargetRoot(), code = itemCode(item);
  if (code) {
    const holder = store.getItemByFeatureCode(code);
    if (holder && holder.id !== item.id) return null;
    const dirs = [resolveProjectPath('features'), path.join(root, 'docs/bugs'), path.join(root, 'docs/plans')];
    const dir = dirs.map((base) => path.join(base, code)).find((at) => fs.statSync(at, { throwIfNoEntry: false })?.isDirectory());
    if (dir) return relForDisplay(root, dir);
  }
  if (item.type !== 'track') return null;
  const double = [...store.items.values()].some((other) => other.id !== item.id && other.type === 'track' && other.title === item.title);
  return !double && scanSubPackages().some((pkg) => pkg.name === item.title) ? item.title : null;
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

/**
 * Attach feature scan/seed REST routes to an Express app.
 */
export function attachFeatureScanRoutes(app, { store, scheduleBroadcast }) {
  app.get('/api/features/scan', (_req, res) => {
    try {
      const features = scanFeatures();
      const packages = scanSubPackages();
      res.json({ features, packages, count: features.length + packages.length });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/features/seed', (_req, res) => {
    try {
      const features = scanFeatures();
      const packages = scanSubPackages();
      const [seeded, pkgCount] = store.batch(() => [seedFeatures(features, store), seedSubPackages(packages, store)]);
      scheduleBroadcast();
      res.json({ ok: true, ...seeded, packages: pkgCount });
    } catch (err) {
      sendWriteError(res, err, 500);
    }
  });
}
