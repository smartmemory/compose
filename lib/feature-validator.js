/**
 * Cross-artifact feature validator.
 *
 * Composes ROADMAP.md row, vision-state.json item, feature.json, feature folder
 * contents, linked artifacts, and cross-feature references. Returns structured
 * findings with severity. Hookable from pre-push.
 *
 * COMP-MCP-VALIDATE — sub-ticket #7 of COMP-MCP-FEATURE-MGMT.
 *
 * Public exports:
 *   validateFeature(cwd, code, options?) → { scope, feature_code, validated_at, findings: [...] }
 *   validateProject(cwd, options?) → { scope, validated_at, findings: [...] }
 *
 * Each finding: { severity: 'error'|'warning'|'info', kind, feature_code?, detail, source? }.
 *
 * Catalog (32 kinds). The original 27 cross-artifact kinds, plus the 5
 * COMP-MCP-XREF-VALIDATE (#16) read-only external-reference kinds:
 *   - XREF_DRIFT            (warning) resolved state blatantly contradicts the
 *                                     citing row / explicit expect=
 *   - XREF_TARGET_MISSING   (error)   github/forgejo 404 / local target absent
 *   - XREF_MALFORMED        (warning) <!--xref:…--> matched but failed grammar
 *   - XREF_RESOLUTION_SKIPPED (warning) offline / no-token / rate-limit / ≥500
 *                                     / gate off — NEVER error, never aborts
 *   - XREF_URL_UNCHECKED    (info)    url + reserved url-class providers
 *                                     (jira|linear|notion|obsidian) — recorded,
 *                                     not resolved
 * Plus FEATURE_JSON_LEFT_OUT (warning): a feature.json the roadmap readers leave
 * out, with the field that is wrong.
 * Plus ENROLLED_RECORD (info): the feature is in the enrolled roadmap, whose
 * records these folder and ROADMAP.md checks do not read.
 * SHARED_FEATURE_NAME (warning): several projects of the roadmap have an item of
 * this name, so none of their records is taken for it.
 * ENROLLED_ROADMAP_UNREADABLE (warning, project scope): that roadmap is damaged.
 * Plus the 5 COMP-COVERAGE-GATE project-scope kinds, which describe Compose's
 * OWN MCP tool surface rather than the workspace (see lib/coverage-gate.js):
 *   - MISSING_EFFECT        (error)   tool definition declares no `effect`
 *   - UNGATED_MUTATION      (warning) mutating tool named by no profile list
 *   - ORPHAN_REGISTRY_TOOL  (warning) canon entry names a tool that is gone
 *   - UNCOVERED_WRITE       (info)    declared canon write absent from that
 *                                     entry's tool list (deny-message honesty)
 *   - COVERAGE_CHECK_SKIPPED (warning) the check itself errored — never aborts
 * These appear in `findings` AND, structured, under `result.coverage`.
 *
 * Full catalog + trigger/degrade/gating contract:
 *   docs/features/COMP-MCP-VALIDATE/design.md
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURE_CODE_RE_STRICT, validateCode } from './feature-code.js';
import { parseRoadmap, splitRoadmapCells } from './roadmap-parser.js';
import { featureRecordFault, listFeatures, readFeature } from './feature-json.js';
import { loadExternalPrefixes } from './project-paths.js';
import { checkRoundtrip, LOSSY_LABELS } from './roadmap-roundtrip.js';
import { isNarrativeOwned, statusSource } from './roadmap-config.js';
import { enrolledFeatures, sharedName } from './roadmap-reader/enrolled-feature.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { readPhaseOrder, readPhaseBlocks, readPreservedSectionAnchors, readPhaseOverrides } from './roadmap-preservers.js';
import { parseCitations } from './xref-citation.js';
import { featureStatusToExternalExpect, featureStatusToVisionStatus, VISION_STATUS_MAP } from './status-projection.js';
import { GitHubApi } from './tracker/github-api.js';
import { ForgejoApi } from './tracker/forgejo-api.js';
import { ArtifactManager } from '../server/artifact-manager.js';
import { filingBarText } from './filing-bar.js';
import { SchemaValidator } from '../server/schema-validator.js';
import {
  resolveRoadmapPathFromConfig, resolveFeaturesPathFromConfig, resolveJournalPathFromConfig,
} from './project-paths.js';
// COMP-COVERAGE-GATE slice 2. Imported from server/mcp-tool-defs.js, NEVER from
// server/compose-mcp.js — the latter connects a StdioServerTransport at module
// load and hangs any importer.
import { TOOLS as MCP_TOOL_DEFS } from '../server/mcp-tool-defs.js';
import { loadToolInventory } from './tool-inventory.js';
import { canonEntries } from './canon-registry.js';
import { PROFILE_POLICY, PHASE_REFINEMENT } from '../server/mcp-tool-policy.js';
import { checkAuthorizationCoverage } from './coverage-gate.js';
import { readDocument } from './key-files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FEATURE_JSON_SCHEMA   = path.resolve(__dirname, '../contracts/feature-json.schema.json');
const VISION_STATE_SCHEMA   = path.resolve(__dirname, '../contracts/vision-state.schema.json');
const ROADMAP_ROW_SCHEMA    = path.resolve(__dirname, '../contracts/roadmap-row.schema.json');


const TERMINAL_STATUSES = new Set(['KILLED', 'SUPERSEDED']);
const VALID_STATUSES = new Set(['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'COMPLETE', 'SUPERSEDED', 'PARKED', 'BLOCKED', 'KILLED']);

// Finding kinds that treat ROADMAP.md as a canonical, machine-comparable source
// — roundtrip/structure derived from feature.json, folder↔row linkage, and any
// drift check that compares a parsed ROADMAP row against feature.json OR
// vision-state. All are false positives in a narrative-owned workspace (#39),
// where ROADMAP.md is hand-authored prose, not a data source. Findings that do
// NOT involve the roadmap (e.g. STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE,
// CONTRADICTORY_PHASE_CLAIM) are real drift and intentionally NOT listed here.
const NARRATIVE_SUPPRESSED_KINDS = new Set([
  'ROUNDTRIP_NOT_FIXED_POINT', 'ROADMAP_LOSSY', 'HIERARCHY_DEPTH_INVALID', 'ORPHAN_PHASE',
  'ROADMAP_ROW_WITHOUT_FOLDER', 'FOLDER_WITHOUT_ROADMAP_ROW', 'ORPHAN_FOLDER',
  'STATUS_MISMATCH_ROADMAP_VS_FEATUREJSON', 'STATUS_MISMATCH_ROADMAP_VS_VISION_STATE',
  'COMPLEXITY_OR_DESCRIPTION_DRIFT',
  // Hand-authored rows are not typed rows — don't validate them against the
  // ROADMAP row schema in a narrative-owned workspace (#39).
  'ROADMAP_ROW_SCHEMA_VIOLATION',
]);

// Drop roadmap-derived findings on a narrative-owned workspace and record the
// skip as a single info finding (#39). Applied at every public entry point
// (validateProject and direct validateFeature) so the CLI/MCP feature scope is
// as clean as the project scope. No-op unless narrative-owned; returns the
// findings unchanged when nothing was suppressed so a clean feature stays quiet.
function applyNarrativeSuppression(findings, ctx) {
  // Deliberately gated on featureJsonMode: "narrative-owned" means feature.json
  // is canonical and ROADMAP.md is a hand-authored sidecar. In legacy
  // roadmap-as-source mode (featureJsonMode=false) feature.json isn't even
  // loaded and the project roundtrip checks don't run, so the roadmap IS a
  // primary source — its row-schema/drift findings are real signal there and
  // must NOT be suppressed. narrative-owned + featureJsonMode=false is a
  // contradictory config; we honor featureJsonMode.
  if (!(ctx.featureJsonMode && ctx.narrativeOwned)) return findings;
  const dropped = findings.filter((f) => NARRATIVE_SUPPRESSED_KINDS.has(f.kind)).length;
  if (dropped === 0) return findings;
  const kept = findings.filter((f) => !NARRATIVE_SUPPRESSED_KINDS.has(f.kind));
  kept.push(finding('info', 'ROADMAP_NARRATIVE_OWNED', undefined,
    `roadmap.narrative=true — ROADMAP.md is hand-authored; ${dropped} roadmap↔feature.json correspondence finding(s) suppressed`));
  return kept;
}

const _validatorCache = {};
function getValidator(schemaPath) {
  if (!_validatorCache[schemaPath]) _validatorCache[schemaPath] = new SchemaValidator(schemaPath);
  return _validatorCache[schemaPath];
}

function nowIso() { return new Date().toISOString(); }

function readProjectConfig(cwd) {
  const configPath = path.join(cwd, '.compose', 'compose.json');
  try { return JSON.parse(fs.readFileSync(configPath, 'utf8')); } catch { return null; }
}

function resolveProjectPaths(cwd) {
  const cfg = readProjectConfig(cwd) || {};
  // Artifact paths may be relocated outside cwd (COMP-PATHS-EXTERNAL); resolve
  // through the shared resolver. vision-state + changelog stay at the root.
  return {
    roadmap: resolveRoadmapPathFromConfig(cwd, cfg),
    visionState: path.join(cwd, '.compose', 'data', 'vision-state.json'),
    features: resolveFeaturesPathFromConfig(cwd, cfg),
    journal: resolveJournalPathFromConfig(cwd, cfg),
    changelog: path.join(cwd, 'CHANGELOG.md'),
  };
}

// ---------------------------------------------------------------------------
// Context loading
// ---------------------------------------------------------------------------

function narrativeStatusMap(roadmapPath, on) {
  const map = new Map();
  if (!on) return map;
  try {
    const read = readNarrativeRoadmap(readDocument(roadmapPath));
    for (const e of [...read.sections, ...read.lists]) if (e.status && !map.has(e.code)) map.set(e.code, e.status);
  } catch { /* roadmap unreadable: handled per-feature, no text status to prefer */ }
  return map;
}

export function loadValidationContext(cwd, options = {}) {
  const paths = resolveProjectPaths(cwd);

  // ROADMAP — direct table-row scan. Validator can't depend on parseRoadmap()
  // alone because lib/roadmap-parser.js:15 requires codes to end in -\d+
  // (STRAT-1, COMP-UI-3). Codes like COMP-MCP-PUBLISH end with non-numeric
  // suffixes and become _anon_*.
  //
  // Column-aware: parse the header row of each table to lock column indices
  // for "Feature" (code) and "Status". This avoids false positives where
  // status values (PARTIAL, COMPLETE) match the strict code regex, or where
  // descriptions contain code-like uppercase tokens.
  let roadmapRows = [];
  // COMP-MCP-XREF-VALIDATE #16: anon-row-safe citation capture. Independent
  // of roadmapByCode (which drops rows whose code is not strict). Additive —
  // does not change roadmapRows / position / roadmapByCode.
  const citationRows = [];
  let citePosition = 0;
  // BUG-26: detect duplicate `## ` phase headings (same identity twice). The
  // typed-writer now converges duplicates on regen, but a checked-in file that
  // is never regenerated could still carry a masked duplicate — surface it so
  // it can't hide as a "lossless fixed point" again.
  const seenPhaseTitles = new Set();
  const duplicatePhaseTitles = new Set();
  try {
    const text = readDocument(options.roadmapPath || paths.roadmap);
    let phaseId = '';
    let position = 0;
    let codeIdx = -1, statusIdx = -1, descIdx = -1;
    let inTable = false;
    let sawSeparator = false;

    for (const rawLine of text.split('\n')) {
      const phaseMatch = rawLine.match(/^##\s+(.+?)(?:\s+—\s+.+)?$/);
      if (phaseMatch) {
        phaseId = phaseMatch[1].trim();
        if (seenPhaseTitles.has(phaseId)) duplicatePhaseTitles.add(phaseId);
        else seenPhaseTitles.add(phaseId);
        inTable = false; sawSeparator = false;
        codeIdx = statusIdx = descIdx = -1;
        continue;
      }
      const rowMatch = rawLine.match(/^\|(.+)\|\s*$/);
      if (!rowMatch) { inTable = false; sawSeparator = false; continue; }

      // Escaped-pipe-aware split (COMP-MCP-VALIDATE-4): a `\|` in a description
      // cell must not shift status-column detection and read prose as the status.
      const cols = splitRoadmapCells(rawLine);

      // Detect header row by column names. Recognize common column-name variants
      // (feature/code/item/name) and (status/state) so non-canonical tables that
      // still follow the convention are picked up (per Codex iter 1).
      const lower = cols.map((c) => c.toLowerCase());
      const featureColIdx = lower.findIndex((c) => ['feature', 'code', 'item', 'name'].includes(c));
      const statusColIdx  = lower.findIndex((c) => ['status', 'state'].includes(c));
      if (featureColIdx >= 0 && statusColIdx >= 0) {
        codeIdx = featureColIdx;
        statusIdx = statusColIdx;
        descIdx = lower.findIndex((c) => ['description', 'desc'].includes(c));
        inTable = true; sawSeparator = false;
        continue;
      }
      // Separator row (---|---|---)
      if (cols.every((c) => /^[-:]+$/.test(c))) {
        if (inTable) sawSeparator = true;
        continue;
      }
      // Data rows only after we've seen header + separator and have valid indices.
      if (!inTable || !sawSeparator || codeIdx < 0 || statusIdx < 0) continue;
      if (codeIdx >= cols.length || statusIdx >= cols.length) continue;

      const codeRaw = cols[codeIdx].replace(/\*/g, '').replace(/`/g, '').trim();
      const description = descIdx >= 0 && descIdx < cols.length ? cols[descIdx] : '';
      const status = cols[statusIdx].replace(/\*/g, '').trim();
      const isStrictCode = FEATURE_CODE_RE_STRICT.test(codeRaw);
      // Anon-inclusive citation row capture (independent counter).
      citePosition += 1;
      citationRows.push({
        code: isStrictCode ? codeRaw : null,
        description,
        status,
        rowPosition: citePosition,
      });
      if (!isStrictCode) continue;
      position += 1;
      roadmapRows.push({ code: codeRaw, description, status, phaseId, position });
    }
  } catch (err) { /* ROADMAP missing — handled per-feature */ }

  const roadmapByCode = new Map(roadmapRows.map((r) => [r.code, r]));

  // Vision state
  let visionItems = [];
  let visionStateRaw = null;
  try {
    visionStateRaw = JSON.parse(fs.readFileSync(paths.visionState, 'utf8'));
    visionItems = Array.isArray(visionStateRaw.items) ? visionStateRaw.items : [];
  } catch { /* missing — handled per-feature */ }

  const visionByCode = new Map();
  for (const item of visionItems) {
    const code = item.lifecycle?.featureCode || item.featureCode;
    if (code && FEATURE_CODE_RE_STRICT.test(code)) visionByCode.set(code, item);
  }

  // Feature folders
  const foldersByCode = new Map();
  if (fs.existsSync(paths.features)) {
    for (const dirent of fs.readdirSync(paths.features, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const code = dirent.name;
      if (!FEATURE_CODE_RE_STRICT.test(code)) continue;
      const dir = path.join(paths.features, code);
      const files = new Set();
      try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) files.add(e.name); } catch {}
      const stat = fs.statSync(dir);
      foldersByCode.set(code, {
        dir,
        files,
        hasFeatureJson: files.has('feature.json'),
        hasKilled: files.has('killed.md'),
        mtime: stat.mtimeMs,
      });
    }
  }

  return {
    cwd,
    paths,
    options,
    roadmapByCode,
    visionByCode,
    visionItems,
    visionStateRaw,
    foldersByCode,
    enrolled: enrolledFeatures(cwd),
    citationRows,
    // BUG-26: phase titles that appeared more than once in ROADMAP.md.
    duplicatePhaseTitles: [...duplicatePhaseTitles],
    // Fall back to .compose/compose.json `externalPrefixes` when the caller did
    // not pass them — the `compose validate` CLI/pre-push path does not, so without
    // this fallback every externally-owned row (e.g. STRAT-*) trips folder-linkage.
    externalPrefixes: (options.externalPrefixes && options.externalPrefixes.length)
      ? options.externalPrefixes
      : loadExternalPrefixes(cwd),
    featureJsonMode: options.featureJsonMode !== false,
    // Narrative-owned (#39): ROADMAP.md is hand-authored, so a parsed roadmap row
    // is NOT a canonical data source. Computed once here and consulted by checks
    // that would otherwise treat a row as authoritative.
    narrativeOwned: isNarrativeOwned(cwd),
    // SM-ROADMAP-RECORDS-1 H1: under roadmap.status_source=narrative (default) the ROADMAP.md text status wins over
    // feature.json on a narrative-owned workspace; under 'record' feature.json wins. code -> status from the narrative read.
    statusSource: statusSource(cwd),
    narrativeStatusByCode: narrativeStatusMap(options.roadmapPath || paths.roadmap, isNarrativeOwned(cwd) && statusSource(cwd) === 'narrative'),
  };
}

/** The roadmap has an item of this name, in one project or in several. */
const onRoadmap = (ctx, code) => Boolean(ctx.enrolled?.byCode.has(code) || ctx.enrolled?.shared.has(code));

// Effective status for per-feature checks. feature.json is canonical; the parsed
// ROADMAP row is only a fallback — and NOT even that on a narrative-owned
// workspace, where the row is hand-authored prose (#39).
export function effectiveStatus(fctx, ctx) {
  // After enrollment the record in the roadmap decides; the file in the feature folder is the earlier copy.
  const record = ctx?.enrolled?.byCode.get(fctx.code);
  if (record?.status) return normalizeStatus(record.status);
  const text = ctx?.narrativeStatusByCode?.get(fctx.code);
  if (text) return normalizeStatus(text);
  return normalizeStatus(fctx.featureJson?.status)
    || (ctx?.narrativeOwned ? null : normalizeStatus(fctx.roadmap?.status));
}

export function loadFeatureContext(cwd, code, ctx) {
  const folder = ctx.foldersByCode.get(code);
  let featureJson = null;
  if (folder?.hasFeatureJson && ctx.featureJsonMode) {
    // Read directly using the configured features path. readFeature() in
    // lib/feature-json.js hardcodes docs/features and would miss configured
    // overrides — fixed per Codex iter 1.
    try {
      const txt = readDocument(path.join(folder.dir, 'feature.json'));
      featureJson = JSON.parse(txt);
    } catch { featureJson = null; }
  }
  const roadmap = ctx.roadmapByCode.get(code);
  const vision = ctx.visionByCode.get(code);
  const killed = !!folder?.hasKilled;
  return { code, folder, featureJson, roadmap, vision, killed };
}

// ---------------------------------------------------------------------------
// Finding factory
// ---------------------------------------------------------------------------

function finding(severity, kind, code, detail, source) {
  const f = { severity, kind, detail };
  if (code) f.feature_code = code;
  if (source) f.source = source;
  return f;
}

// A code owned by another repo (matches a declared externalPrefix, e.g. STRAT-*)
// is a cross-repo REFERENCE. Compose can validate that the reference resolves, but
// not the external feature's local artifacts, completion records, folder layout,
// row-schema, or authoritative status — all of which live in the owning repo. The
// per-feature local-correspondence checks consult this and skip such codes.
function isExternalCode(code, ctx) {
  return !!code && (ctx?.externalPrefixes || []).some((p) => code.startsWith(p));
}

// ---------------------------------------------------------------------------
// Per-feature checks
// ---------------------------------------------------------------------------

function runKilledModeChecks(fctx, findings, narrativeOwned = false) {
  const { code, folder, roadmap, vision, featureJson } = fctx;
  // KILLED_STATUS_NOT_TERMINAL
  const statuses = [];
  // On a narrative-owned workspace the ROADMAP row is hand-authored, not a
  // canonical data source, so a non-terminal roadmap status is not real drift
  // (#39). feature.json / vision-state are still checked.
  if (!narrativeOwned && roadmap?.status) statuses.push({ src: 'roadmap', val: String(roadmap.status).toUpperCase() });
  if (featureJson?.status) statuses.push({ src: 'feature.json', val: String(featureJson.status).toUpperCase() });
  if (vision?.status) statuses.push({ src: 'vision-state', val: String(vision.status).toUpperCase() });
  for (const s of statuses) {
    if (!TERMINAL_STATUSES.has(s.val)) {
      findings.push(finding('error', 'KILLED_STATUS_NOT_TERMINAL', code,
        `${s.src} status is ${s.val} but killed.md is present; expected KILLED or SUPERSEDED`, s.src));
    }
  }
  // KILLED_SUCCESSOR_NOT_LINKED
  try {
    const killedText = readDocument(path.join(folder.dir, 'killed.md'));
    const candidateCodes = new Set();
    const re = /\b([A-Z][A-Z0-9-]*[A-Z0-9])\b/g;
    let m;
    while ((m = re.exec(killedText))) {
      const candidate = m[1];
      if (candidate !== code && FEATURE_CODE_RE_STRICT.test(candidate)) candidateCodes.add(candidate);
    }
    if (candidateCodes.size > 0) {
      const links = featureJson?.links || [];
      const supersedes = new Set(links.filter((l) => l.kind === 'supersedes').map((l) => l.to_code));
      const matched = [...candidateCodes].some((c) => supersedes.has(c));
      if (!matched) {
        findings.push(finding('warning', 'KILLED_SUCCESSOR_NOT_LINKED', code,
          `killed.md mentions ${[...candidateCodes].join(', ')} but no link with kind 'supersedes' targets any of them`));
      }
    }
  } catch { /* killed.md not readable — skip */ }
}

function runSchemaChecks(fctx, ctx, findings) {
  const { code, featureJson, vision, roadmap } = fctx;
  if (featureJson) {
    const v = getValidator(FEATURE_JSON_SCHEMA);
    const r = v.validateRoot(featureJson);
    if (!r.valid) {
      for (const e of r.errors) {
        findings.push(finding('error', 'FEATURE_JSON_SCHEMA_VIOLATION', code,
          `${e.instancePath || '/'}: ${e.message}`));
      }
    }
  }
  if (vision) {
    // Validate the vision-state item against the Item subschema. Compose Ajv-friendly
    // ref against the loaded schema's $defs.
    const v = getValidator(VISION_STATE_SCHEMA);
    if (!v._itemValidator) {
      try {
        v._itemValidator = v.ajv.compile({ $ref: `${v.schema.$id}#/definitions/Item` });
      } catch { v._itemValidator = null; }
    }
    if (v._itemValidator) {
      const ok = v._itemValidator(vision);
      if (!ok) {
        for (const e of (v._itemValidator.errors || [])) {
          findings.push(finding('error', 'VISION_STATE_SCHEMA_VIOLATION', code,
            `${e.instancePath || '/'}: ${e.message}`));
        }
      }
    }
  }
  if (roadmap && !isExternalCode(code, ctx)) {
    const v = getValidator(ROADMAP_ROW_SCHEMA);
    const r = v.validateRoot(roadmap);
    if (!r.valid) {
      for (const e of r.errors) {
        findings.push(finding('warning', 'ROADMAP_ROW_SCHEMA_VIOLATION', code,
          `${e.instancePath || '/'}: ${e.message}`));
      }
    }
  }
}

function normalizeStatus(s) {
  if (!s) return null;
  return String(s).toUpperCase();
}

// Compare at the roadmap level of detail. Tracker-to-tracker comparisons
// keep PARTIAL distinct. The board has its own ready and review substates.
function projectToVisionStatus(s) {
  // Delegate to the canonical write-side mapping (COMP-MCP-VALIDATE-3) so the
  // status a projection WRITES is exactly what this comparison considers a
  // match. The helper speaks lowercase vision vocabulary; this comparison runs
  // in the UPPERCASE space, so re-uppercase. Vision-native statuses with no
  // feature-vocab key (ready/review) fold to null in the helper — fall back to
  // identity to preserve the prior behavior.
  if (!s) return s;
  const lower = featureStatusToVisionStatus(s);
  return lower ? lower.toUpperCase() : s;
}

// A board substate is not an execution approval. Do not bless ready when
// required dependencies are incomplete or their status cannot be verified.
function readyPrerequisites(fctx, ctx) {
  const links = fctx.featureJson?.links ?? [];
  return Array.isArray(links) && links.every(link => {
    if (link?.kind !== 'depends_on' || link.strength === 'soft') return true;
    const target = link.to_code;
    if (!target || link.to_project !== undefined || isExternalCode(target, ctx)) return false;
    const dep = loadFeatureContext(ctx.cwd, target, ctx);
    return dep.featureJson?.code === target && effectiveStatus(dep, ctx) === 'COMPLETE';
  });
}

function runStateMismatchChecks(fctx, ctx, findings) {
  const { code, roadmap, vision, featureJson } = fctx;
  // Compose is not the authority on an external feature's status — its ROADMAP/
  // vision rows are cross-repo mirrors that may legitimately lag the owning repo.
  if (isExternalCode(code, ctx)) return;
  const rStatus = normalizeStatus(roadmap?.status);
  const fStatus = normalizeStatus(featureJson?.status);
  const vStatus = normalizeStatus(vision?.status);
  // Status mismatches: error when both sources are post-PLANNED (real drift in
  // active or shipped work). Warning when one side is PLANNED (commonly stale
  // vision-state for shipped features — migration debt).
  function statusSeverity(a, b) {
    return (a === 'PLANNED' || b === 'PLANNED') ? 'warning' : 'error';
  }
  if (rStatus && fStatus && rStatus !== fStatus) {
    findings.push(finding(statusSeverity(rStatus, fStatus),
      'STATUS_MISMATCH_ROADMAP_VS_FEATUREJSON', code,
      `ROADMAP says ${rStatus}, feature.json says ${fStatus}`));
  }
  // Project BOTH sides to the vision vocabulary (PARTIAL→IN_PROGRESS) before
  // comparing. Projecting the tracker side stops a legitimately-PARTIAL feature
  // false-firing against a vision item that can only say in_progress; projecting
  // the vision side keeps it symmetric so a malformed/legacy vision status of
  // "partial" (schema-invalid — reported as VISION_STATE_SCHEMA_VIOLATION) still
  // aligns with tracker PARTIAL instead of double-reporting. Real drift (PARTIAL
  // vs complete/planned) still differs and fires.
  const rVis = projectToVisionStatus(rStatus);
  const fVis = projectToVisionStatus(fStatus);
  const vVis = vStatus === 'READY' && !readyPrerequisites(fctx, ctx)
    ? vStatus
    : VISION_STATUS_MAP[vStatus?.toLowerCase()] ?? projectToVisionStatus(vStatus);
  if (rStatus && vStatus && rVis !== vVis) {
    findings.push(finding(statusSeverity(rVis, vVis),
      'STATUS_MISMATCH_ROADMAP_VS_VISION_STATE', code,
      `ROADMAP says ${rStatus}, vision-state says ${vStatus}`));
  }
  if (fStatus && vStatus && fVis !== vVis) {
    findings.push(finding(statusSeverity(fVis, vVis),
      'STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE', code,
      `feature.json says ${fStatus}, vision-state says ${vStatus}`));
  }
  // CONTRADICTORY_PHASE_CLAIM — compare LIFECYCLE phase to LIFECYCLE phase.
  // feature.json's top-level `phase` holds the ROADMAP heading (e.g. "Phase 7:
  // MCP Writers"), NOT a lifecycle stage; comparing it to vision-state's
  // lifecycle phase ("vision"/"explore_design"/…) is a category mismatch that
  // false-fired on ~every feature with a vision item. Use only the lifecycle
  // sources on both sides — which is what the "does not involve the roadmap"
  // comment above always intended. (feature.json doesn't currently carry a
  // lifecycle phase, so this correctly yields no finding until it does.)
  const fPhase = featureJson?.lifecycle?.currentPhase;
  // Lifecycle phase ONLY on both sides. Do NOT fall back to vision.phase — that
  // is the legacy board-column taxonomy (planning|implementation|…), a different
  // vocabulary from lifecycle.currentPhase (explore_design|blueprint|…), and
  // mixing them reintroduces the category mismatch this fix removes (Codex).
  const vPhase = vision?.lifecycle?.currentPhase;
  if (fPhase && vPhase && fPhase !== vPhase) {
    findings.push(finding('error', 'CONTRADICTORY_PHASE_CLAIM', code,
      `feature.json lifecycle phase '${fPhase}' vs vision-state phase '${vPhase}'`));
  }
  // COMPLEXITY_OR_DESCRIPTION_DRIFT
  if (roadmap && featureJson) {
    if (roadmap.description && featureJson.description &&
        roadmap.description.trim() !== featureJson.description.trim() &&
        // Tolerate ROADMAP descriptions being truncated with "..."
        !roadmap.description.endsWith('...')) {
      findings.push(finding('warning', 'COMPLEXITY_OR_DESCRIPTION_DRIFT', code,
        `ROADMAP description differs from feature.json description`));
    }
  }
}

function runFolderRoadmapLinkageChecks(fctx, ctx, findings) {
  const { code, folder, roadmap, vision, featureJson } = fctx;
  const rStatus = normalizeStatus(roadmap?.status);

  // Externally-owned codes (e.g. STRAT-*) are cross-repo references whose folder,
  // artifacts, and row layout live in the owning project — folder-linkage does not
  // apply, so skip the whole check (row↔folder, folder↔row, empty-folder).
  if (isExternalCode(code, ctx)) return;

  if (roadmap && !folder) {
    // Severity model for missing folder:
    //   IN_PROGRESS         → error (active work without a tracking artifact)
    //   PARTIAL / BLOCKED   → warning (sub-tickets may live elsewhere; partial progress)
    //   PLANNED             → warning (un-started work)
    //   COMPLETE / SUPERSEDED / KILLED / PARKED / unknown → warning (historical baseline)
    if (rStatus === 'IN_PROGRESS') {
      findings.push(finding('error', 'ROADMAP_ROW_WITHOUT_FOLDER', code,
        `ROADMAP row status is IN_PROGRESS (active work) but no folder exists`));
    } else {
      findings.push(finding('warning', 'ROADMAP_ROW_WITHOUT_FOLDER', code,
        `ROADMAP row status is ${rStatus || 'unknown'} but no folder (legacy/partial/planned baseline)`));
    }
  }
  if (folder && !roadmap && !onRoadmap(ctx, code)) {
    findings.push(finding('warning', 'FOLDER_WITHOUT_ROADMAP_ROW', code,
      `Feature folder exists but no row in ROADMAP.md`));
  }
  if (folder && !folder.hasFeatureJson && ctx.featureJsonMode) {
    findings.push(finding('info', 'FOLDER_WITHOUT_FEATURE_JSON', code,
      `Feature folder exists but no feature.json`));
  }
  // EMPTY_FEATURE_FOLDER — folder has no design/plan/blueprint and no killed.md.
  // Silent exemption for folders younger than 24h (mtime).
  if (folder && !folder.hasKilled) {
    const hasContent = ['design.md', 'plan.md', 'blueprint.md', 'prd.md', 'architecture.md', 'report.md']
      .some((f) => folder.files.has(f));
    if (!hasContent) {
      const ageMs = Date.now() - folder.mtime;
      if (ageMs > 24 * 60 * 60 * 1000) {
        findings.push(finding('warning', 'EMPTY_FEATURE_FOLDER', code,
          `Feature folder has no canonical artifacts (design/plan/blueprint/prd/architecture/report)`));
      }
    }
  }
}

function runArtifactLinkChecks(fctx, ctx, findings) {
  const { code, folder, featureJson } = fctx;
  if (!folder) return;
  // External features keep their design/report/artifacts in the owning repo.
  if (isExternalCode(code, ctx)) return;
  const featureRootArg = ctx.paths.features;
  const am = new ArtifactManager(featureRootArg);
  let assessment = null;
  try { assessment = am.assess(code); } catch { /* fall through */ }

  // MISSING_DESIGN_ARTIFACT — error for active work, warning for COMPLETE (legacy may not have design.md).
  const status = effectiveStatus(fctx, ctx);
  const ACTIVE_STATUSES = new Set(['IN_PROGRESS', 'PARTIAL', 'BLOCKED']);
  if (status && !folder.files.has('design.md')) {
    if (ACTIVE_STATUSES.has(status)) {
      findings.push(finding('error', 'MISSING_DESIGN_ARTIFACT', code,
        `Feature is ${status} (active work) but design.md is missing`));
    } else if (status === 'COMPLETE') {
      findings.push(finding('warning', 'MISSING_DESIGN_ARTIFACT', code,
        `Feature is COMPLETE but design.md is missing (legacy migration debt; current writers do not enforce this retroactively)`));
    }
    // PLANNED / SUPERSEDED / KILLED / PARKED — no finding (expected baseline)
  }
  // MISSING_COMPLETION_REPORT (info, COMPLETE)
  // The report phase is OPTIONAL/skippable (small features legitimately never
  // write one), so a missing report.md is informational, not warning-level debt.
  // COMP-BUILD-QUICK-1: the quick lifecycle (compose build --quick) omits the
  // report phase by design and stamps built_via:'build-quick' on feature.json at
  // ship — those stay fully exempt (no finding at all).
  if (status === 'COMPLETE' && !folder.files.has('report.md') &&
      featureJson?.built_via !== 'build-quick') {
    findings.push(finding('info', 'MISSING_COMPLETION_REPORT', code,
      `Feature is COMPLETE without report.md — the report phase is optional (skippable for small features); informational only`));
  }

  // DANGLING_ARTIFACT_LINK + ARTIFACT_OUTSIDE_FEATURE_FOLDER
  const links = featureJson?.artifacts || [];
  for (const a of links) {
    const artPath = a.path && path.isAbsolute(a.path) ? a.path : path.join(ctx.cwd, a.path || '');
    if (a.path && !fs.existsSync(artPath)) {
      findings.push(finding('error', 'DANGLING_ARTIFACT_LINK', code,
        `Linked ${a.type || 'artifact'} path does not exist: ${a.path}`));
    }
    if (a.path && a.type !== 'journal' && a.type !== 'snapshot' && a.type !== 'incident') {
      // Boundary-aware check with .. normalization: paths like
      // /root/docs/features/FEAT-1/../FEAT-2/plan.md resolve outside FEAT-1
      // even though they syntactically start with the folder path. Resolve
      // both sides before comparing (per Codex iter 2).
      const normArt = path.resolve(artPath);
      const normFolder = path.resolve(folder.dir);
      const inFolder = normArt === normFolder || normArt.startsWith(normFolder + path.sep);
      if (!inFolder) {
        findings.push(finding('error', 'ARTIFACT_OUTSIDE_FEATURE_FOLDER', code,
          `Linked ${a.type} ${a.path} is not under ${path.relative(ctx.cwd, folder.dir)}`));
      }
    }
  }
}

// COMP-DOGFOOD-CONTROL-INCIDENT-1 (row H of COMP-DOGFOOD-1): the FILING BAR in
// claude/rules/review-loop.md. A `kind: control` feature is a new guard, daemon,
// gate, watcher or kill switch, and needs the ledger line of the incident that
// justifies it. A linked line that has since changed is a WARNING, not an error.
function runControlIncidentChecks(fctx, ctx, findings) {
  const { code, featureJson } = fctx;
  if (featureJson?.kind !== 'control') return;
  const incidents = (featureJson.artifacts || []).filter((a) => a.type === 'incident');
  if (incidents.length === 0) {
    const bar = filingBarText(ctx.cwd);
    if (bar.warning) {
      console.warn(bar.warning);
      findings.push(finding('warning', 'FILING_BAR_FALLBACK', code, bar.warning));
    }
    findings.push(finding('error', 'CONTROL_NO_INCIDENT', code, bar.text));
    return;
  }
  for (const a of incidents) {
    let current = null;
    try {
      current = readDocument(path.join(ctx.cwd, a.path || '')).split('\n')[(a.line || 0) - 1];
    } catch { /* a missing file is DANGLING_ARTIFACT_LINK's finding */ continue; }
    if (current === undefined || !current.startsWith(a.text || '')) {
      findings.push(finding('warning', 'INCIDENT_LINE_CHANGED', code,
        `incident ${a.path}:${a.line} no longer starts with the text stored when it was linked; the ledger was rewritten, re-link the incident`));
    }
  }
}

// COMP-DOGFOOD-ESTIMATES-1 (row G of COMP-DOGFOOD-1): a duration typed into feature.json is a recalled number.
// Only a script line (estimate.py output, with its as_of) may sit under these keys.
const TYPED_DURATION_KEYS = ['eta', 'due', 'estimate', 'duration', 'estimated_hours', 'est_hours'];
const SCRIPT_LINE_RE = /^(ESTIMATE|EST|DUE) .* as_of 20/;

function runTypedDurationChecks(fctx, ctx, findings) {
  const { code, featureJson } = fctx;
  if (!featureJson) return;
  for (const key of TYPED_DURATION_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(featureJson, key)) continue;
    const v = featureJson[key];
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && SCRIPT_LINE_RE.test(v)) continue;
    findings.push(finding('error', 'TYPED_DURATION', code,
      `feature.json carries a typed duration in "${key}". Estimates come from estimate.py, quoted with as_of, or NO DATA. ` +
      `Remove "${key}", or store the script's own line (it starts with ESTIMATE, EST or DUE and contains " as_of 20").`));
  }
}

// A local-provider external reference uses to_code in the cited repo.
// Only the external resolver can establish whether its target exists. A
// missing sibling must never nominate a link for local dangling repair.
export function danglingLocalTarget(link, ctx) {
  if (!link?.to_code) return false;
  if (link.kind === 'external' && link.provider === 'local' &&
      typeof link.repo === 'string' && /^[A-Za-z0-9._-]+$/.test(link.repo) &&
      !['.', '..'].includes(link.repo) && FEATURE_CODE_RE_STRICT.test(link.to_code)) return false;
  return !ctx.foldersByCode.has(link.to_code) && !ctx.roadmapByCode.has(link.to_code)
    && !ctx.visionByCode.has(link.to_code) && !onRoadmap(ctx, link.to_code);
}

function runCrossFeatureRefChecks(fctx, ctx, findings) {
  const { code, featureJson } = fctx;
  if (!featureJson?.links) return;
  for (const link of featureJson.links) {
    if (danglingLocalTarget(link, ctx)) {
      findings.push(finding('error', 'DANGLING_LINK_FEATURES_TARGET', code,
        `link kind=${link.kind} → ${link.to_code} does not exist in any source`));
    }
  }
  // UNREFERENCED_FOLLOWUP — design.md mentions a code as parent but no typed link
  const design = path.join(fctx.folder?.dir || '', 'design.md');
  if (fs.existsSync(design)) {
    let text = '';
    try { text = readDocument(design); } catch {}
    const linkedTo = new Set((featureJson.links || []).map((l) => l.to_code));
    const matches = text.match(/\bparent[^.]*?([A-Z][A-Z0-9-]*[A-Z0-9])/i);
    if (matches && matches[1] && matches[1] !== code && !linkedTo.has(matches[1])) {
      findings.push(finding('info', 'UNREFERENCED_FOLLOWUP', code,
        `design.md mentions parent ${matches[1]} but no typed link references it`));
    }
  }
  // SUPERSEDED_WITHOUT_LINK — non-killed feature in SUPERSEDED status without a
  // typed `supersedes` link to the successor.
  const status = effectiveStatus(fctx, ctx);
  if (status === 'SUPERSEDED' && !fctx.killed) {
    const links = featureJson?.links || [];
    const hasSupersedes = links.some((l) => l.kind === 'supersedes' && l.to_code);
    if (!hasSupersedes) {
      findings.push(finding('info', 'SUPERSEDED_WITHOUT_LINK', code,
        `Feature is SUPERSEDED but has no link with kind 'supersedes' identifying the successor`));
    }
  }
}

function runCoherenceChecks(fctx, ctx, findings) {
  const { code, featureJson } = fctx;
  // External features record their changelog/journal in the owning repo, so
  // compose can't (and shouldn't) assert those entries exist here.
  if (isExternalCode(code, ctx)) return;
  // COMPLETION_WITHOUT_CHANGELOG — check at project level, but per-feature too
  const status = effectiveStatus(fctx, ctx);
  if (status === 'COMPLETE' || status === 'PARTIAL') {
    let changelog = '';
    try { changelog = readDocument(ctx.paths.changelog); } catch {}
    const headerRe = new RegExp(`^###\\s+${code.replace(/[-/\\^$*+?.()|[\\]{}]/g, '\\$&')}\\b`, 'm');
    if (changelog && !headerRe.test(changelog)) {
      findings.push(finding('warning', 'COMPLETION_WITHOUT_CHANGELOG', code,
        `Feature is ${status} but no CHANGELOG.md entry references the code`));
    }
    // MISSING_COMPLETION_JOURNAL — heuristic: any journal file mentions the code
    if (status === 'COMPLETE') {
      const journalDir = ctx.paths.journal;
      let mentioned = false;
      try {
        for (const f of fs.readdirSync(journalDir)) {
          if (!f.endsWith('.md') || f === 'README.md') continue;
          try {
            const text = readDocument(path.join(journalDir, f));
            if (text.includes(code)) { mentioned = true; break; }
          } catch {}
        }
      } catch {}
      if (!mentioned) {
        findings.push(finding('warning', 'MISSING_COMPLETION_JOURNAL', code,
          `Feature is COMPLETE but no journal entry references the code`));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Project-level cross-cutting checks
// ---------------------------------------------------------------------------

// A record the roadmap readers leave out, named with the field that is wrong. Without this the feature
// silently misses from every list. A warning: older and hand-made files must not start to block a push.
function runLeftOutRecordCheck(ctx, codes, findings) {
  if (!ctx.featureJsonMode) return;
  for (const code of codes) {
    const fault = featureRecordFault(ctx.paths.features, code);
    if (fault) findings.push(finding('warning', 'FEATURE_JSON_LEFT_OUT', code, `left out of the roadmap and every list: ${fault}`));
  }
}

// Every folder, also those whose name is no strict feature code: the readers look at them too.
function featureFolderNames(ctx) {
  if (!fs.existsSync(ctx.paths.features)) return [];
  return fs.readdirSync(ctx.paths.features, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

function runOrphanFolderCheck(ctx, findings) {
  for (const [code, folder] of ctx.foldersByCode) {
    const inRoadmap = ctx.roadmapByCode.has(code);
    const inVision = ctx.visionByCode.has(code);
    if (!inRoadmap && !inVision && !onRoadmap(ctx, code) && !folder.hasKilled) {
      // Downgrade to info for folders matching externalPrefixes
      const isExternal = ctx.externalPrefixes.some((p) => code.startsWith(p));
      const sev = isExternal ? 'info' : 'warning';
      findings.push(finding(sev, 'ORPHAN_FOLDER', code,
        `Feature folder exists but code is in neither ROADMAP nor vision-state`));
    }
  }
}

function runChangelogReferenceCheck(ctx, findings) {
  let text = '';
  try { text = readDocument(ctx.paths.changelog); } catch { return; }
  const headerRe = /^###\s+([A-Z][A-Z0-9-]*[A-Z0-9])(?:\s|$)/gm;
  let m;
  while ((m = headerRe.exec(text))) {
    const code = m[1];
    // External codes (e.g. STRAT-*) are legitimately referenced in compose's
    // CHANGELOG without a local folder/row — their home is the owning repo.
    if (isExternalCode(code, ctx)) continue;
    if (!ctx.roadmapByCode.has(code) && !ctx.foldersByCode.has(code) && !ctx.visionByCode.has(code) && !onRoadmap(ctx, code)) {
      // Downgraded from error: many shipped features have CHANGELOG entries without
      // ROADMAP rows or vision-state items (legacy pattern where CHANGELOG is the
      // source of truth for what shipped). Until COMP-FEATURE-FOLDER-BASELINE-CLEANUP
      // lands, this is migration debt, not regression.
      findings.push(finding('warning', 'CHANGELOG_MENTIONS_MISSING_FEATURE', code,
        `CHANGELOG entry header references feature code with no ROADMAP/vision-state/folder (legacy pattern)`));
    }
  }
}

function runJournalIndexDriftCheck(ctx, findings) {
  const indexPath = path.join(ctx.paths.journal, 'README.md');
  let indexText = '';
  try { indexText = readDocument(indexPath); } catch { return; }
  const indexedFiles = new Set();
  const linkRe = /\(([\d-]+-session-\d+-[^)]+\.md)\)/g;
  let m;
  while ((m = linkRe.exec(indexText))) indexedFiles.add(m[1]);
  let actualFiles = new Set();
  try {
    for (const f of fs.readdirSync(ctx.paths.journal)) {
      if (f === 'README.md' || !f.endsWith('.md')) continue;
      actualFiles.add(f);
    }
  } catch { return; }
  for (const f of indexedFiles) {
    if (!actualFiles.has(f)) {
      findings.push(finding('error', 'JOURNAL_INDEX_VS_FILES_DRIFT', null,
        `Journal index references ${f} but the file does not exist`));
    }
  }
  for (const f of actualFiles) {
    if (!indexedFiles.has(f)) {
      findings.push(finding('error', 'JOURNAL_INDEX_VS_FILES_DRIFT', null,
        `Journal file ${f} exists but is not in the index`));
    }
  }
}

// BUG-26: surface duplicate `## ` phase headings in ROADMAP.md. The typed-writer
// now converges duplicates on regen, but a checked-in, never-regenerated file
// could still carry one — and `roadmap check` masks it as a "lossless fixed
// point". One warning per duplicated title (project-level, code=null).
function runDuplicatePhaseHeadingCheck(ctx, findings) {
  for (const title of ctx.duplicatePhaseTitles || []) {
    findings.push(finding('warning', 'DUPLICATE_PHASE_HEADING', null,
      `Phase heading "## ${title}" appears more than once in ROADMAP.md — duplicate sections re-split on every regen and mask each other as a "lossless fixed point". Merge them (give phase-less features a phase, or collapse the source blocks).`,
      'ROADMAP.md'));
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function validateFeature(cwd, code, options = {}) {
  validateCode(code);
  return validateInContext(cwd, code, loadValidationContext(cwd, options), options);
}

function validateInContext(cwd, code, ctx, options) {
  const findings = [];

  // FEATURE_NOT_FOUND — uniform shape rather than throw.
  const enrolled = onRoadmap(ctx, code), projects = ctx.enrolled.shared.get(code);
  const exists = enrolled || ctx.foldersByCode.has(code) || ctx.roadmapByCode.has(code) || ctx.visionByCode.has(code);
  if (!exists && ctx.enrolled.fault) throw new Error(`${ctx.enrolled.fault} It is not known whether ${code} is in it.`);
  if (!exists) {
    findings.push(finding('error', 'FEATURE_NOT_FOUND', code,
      `Feature code is strict-regex-valid but exists in no source (no folder, no ROADMAP row, no vision-state item)`));
    return { scope: 'feature', feature_code: code, validated_at: nowIso(), findings };
  }

  if (enrolled && ctx.enrolled.enrolled && !options._deferNarrative) {
    findings.push(finding('info', 'ENROLLED_RECORD', code,
      'This feature is in the enrolled roadmap. The checks here read the feature folder and ROADMAP.md, not that record, so its plan and its landing were not checked.'));
  }

  if (projects) findings.push(finding('warning', 'SHARED_FEATURE_NAME', code, `${sharedName(code, projects)} No status of the roadmap was used for it here.`));

  // The project scope checks all folders at once.
  if (!options._deferNarrative) runLeftOutRecordCheck(ctx, [code], findings);
  const fctx = loadFeatureContext(cwd, code, ctx);

  if (fctx.killed) {
    runKilledModeChecks(fctx, findings, ctx.narrativeOwned);
    const kf = options._deferNarrative ? findings : applyNarrativeSuppression(findings, ctx);
    return { scope: 'feature', feature_code: code, validated_at: nowIso(), findings: kf };
  }

  runSchemaChecks(fctx, ctx, findings);
  runStateMismatchChecks(fctx, ctx, findings);
  runFolderRoadmapLinkageChecks(fctx, ctx, findings);
  runArtifactLinkChecks(fctx, ctx, findings);
  runControlIncidentChecks(fctx, ctx, findings);
  runTypedDurationChecks(fctx, ctx, findings);
  runCrossFeatureRefChecks(fctx, ctx, findings);
  runCoherenceChecks(fctx, ctx, findings);

  // Direct feature-scope calls suppress roadmap-derived findings here; when
  // invoked by validateProject (_deferNarrative) the project does it once over
  // the aggregate so the info finding isn't multiplied per feature (#39).
  const kept = options._deferNarrative ? findings : applyNarrativeSuppression(findings, ctx);
  return { scope: 'feature', feature_code: code, validated_at: nowIso(), findings: kept };
}

// ---------------------------------------------------------------------------
// COMP-MCP-XREF-VALIDATE #16 — read-only external-reference staleness checks
// ---------------------------------------------------------------------------

const WS_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;
const URL_CLASS = new Set(['url', 'jira', 'linear', 'notion', 'obsidian']);
const TERMINAL_ISH = new Set(['COMPLETE', 'SUPERSEDED']);
const OPEN_ISH = new Set(['PLANNED', 'IN_PROGRESS']);

function resolveCitingWorkspaceId(cwd, options, cfg) {
  if (options.citingWorkspaceId) return options.citingWorkspaceId;
  if (cfg && typeof cfg.workspaceId === 'string' && WS_ID_RE.test(cfg.workspaceId)) {
    return cfg.workspaceId;
  }
  const base = path.basename(cwd);
  return base === 'forge' ? 'forge-top' : base;
}

function xrefGateOn(options, cfg) {
  return options.external === true
    || process.env.COMPOSE_XREF_ONLINE === '1'
    || !!(cfg && cfg.xref && cfg.xref.prePushOnline === true);
}

// Build the normalized ExternalRef list from both carriers (roadmap citations
// — anon-row-safe — and feature.json links[] kind:"external"). Parse errors
// from the grammar become XREF_MALFORMED findings.
function collectExternalRefs(ctx, citingWorkspaceId, findings) {
  const refs = [];
  for (const row of ctx.citationRows || []) {
    const { refs: parsed, errors } = parseCitations(row.description || '');
    for (const e of errors) {
      findings.push(finding(
        'warning', 'XREF_MALFORMED', row.code || undefined,
        `row #${row.rowPosition}: malformed xref citation (${e.reason}) — "${String(row.description).slice(0, 80)}"`,
        'roadmap-citation',
      ));
    }
    for (const p of parsed) {
      refs.push({
        source: 'roadmap-citation',
        citing: {
          workspaceId: citingWorkspaceId,
          code: row.code || null,
          rowPosition: row.rowPosition,
          rowDescription: String(row.description || '').slice(0, 80),
          status: row.status || null,
        },
        provider: p.provider, repo: p.repo, issue: p.issue,
        toCode: p.toCode, url: p.url, expect: p.expect, note: p.note,
        expect_labels: p.expect_labels ?? null,
        derive_expect: p.derive_expect ?? null,
      });
    }
  }
  for (const [code, folder] of ctx.foldersByCode) {
    if (!folder.hasFeatureJson) continue;
    let fj;
    try { fj = JSON.parse(fs.readFileSync(path.join(folder.dir, 'feature.json'), 'utf8')); }
    catch { continue; }
    if (!Array.isArray(fj.links)) continue;
    for (const l of fj.links) {
      if (l && l.kind === 'external') {
        refs.push({
          source: 'feature-json-link',
          citing: {
            workspaceId: citingWorkspaceId,
            code,
            rowPosition: null,
            rowDescription: null,
            status: fj.status || ctx.roadmapByCode.get(code)?.status || null,
          },
          provider: l.provider, repo: l.repo ?? null, issue: l.issue ?? null,
          toCode: l.to_code ?? null, url: l.url ?? null,
          expect: l.expect ?? null, note: l.note ?? null,
          expect_labels: l.expect_labels ?? null,
          derive_expect: l.derive_expect ?? null,
        });
      }
    }
  }
  return refs;
}

function locatorDetail(ref, msg) {
  // citing.workspaceId is the spec-contracted "citing label" (spec §3.3/§4):
  // surface it so cross-repo findings name which workspace cited the ref.
  const ws = ref.citing.workspaceId ? `[${ref.citing.workspaceId}] ` : '';
  if (ref.citing.code) return `${ws}${msg}`;
  return `${ws}row #${ref.citing.rowPosition}: "${ref.citing.rowDescription}" — ${msg}`;
}

function issueTrackerDrift(ref, state) {
  // Promotion-created links derive their expectation from the current
  // canonical feature status. Use the same projection as xref-push so
  // validation cannot disagree with the state a push would apply.
  if (ref.derive_expect === true) {
    const expect = featureStatusToExternalExpect(ref.citing.status);
    if (expect === null) return null;
    return state !== expect
      ? `expected ${ref.repo}#${ref.issue} to be ${expect} but it is ${state}`
      : null;
  }
  // explicit expect is authoritative
  if (ref.expect === 'open' || ref.expect === 'closed') {
    return state !== ref.expect
      ? `expected ${ref.repo}#${ref.issue} to be ${ref.expect} but it is ${state}`
      : null;
  }
  // absent expect → derive from citing-row status; blatant contradiction only
  const s = ref.citing.status;
  if (TERMINAL_ISH.has(s) && state === 'open') {
    return `citing row is ${s} but ${ref.repo}#${ref.issue} is still open`;
  }
  if (OPEN_ISH.has(s) && state === 'closed') {
    return `citing row is ${s} but ${ref.repo}#${ref.issue} is already closed`;
  }
  return null;
}

function issueTrackerLabelDrift(ref, labels) {
  if (!Array.isArray(ref.expect_labels) || ref.expect_labels.length === 0) return null;
  const current = new Set((Array.isArray(labels) ? labels : [])
    .map((label) => (label && label.name != null ? label.name : label)));
  const missing = [...new Set(ref.expect_labels)].filter((label) => !current.has(label));
  if (missing.length === 0) return null;
  const noun = missing.length === 1 ? 'label' : 'labels';
  return `missing expected ${noun} ${missing.join(', ')} on ${ref.repo}#${ref.issue}`;
}

async function resolveGithubRef(ref, gh, findings) {
  const code = ref.citing.code || undefined;
  let r;
  try {
    r = await gh.getIssueResult(ref.issue);
  } catch (e) {
    if (e && e.rateLimit) { const x = new Error('ratelimit'); x._rateLimit = true; throw x; }
    // offline / fetch reject / unexpected — per-ref degrade
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `github resolution skipped for ${ref.repo}#${ref.issue}: ${e && e.message ? e.message : e}`),
      ref.source,
    ));
    return;
  }
  if (r.status === 404) {
    findings.push(finding(
      'error', 'XREF_TARGET_MISSING', code,
      locatorDetail(ref, `github ${ref.repo}#${ref.issue} not found (404)`),
      ref.source,
    ));
    return;
  }
  if (r.status < 200 || r.status >= 300) {
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `github ${ref.repo}#${ref.issue} unresolved (HTTP ${r.status})`),
      ref.source,
    ));
    return;
  }
  if (!r.body || (r.body.state !== 'open' && r.body.state !== 'closed')) {
    // 2xx but unparseable/missing state (github-api.js _req coerces JSON
    // parse failures to {}) — degrade, do not assume a state.
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `github ${ref.repo}#${ref.issue} returned no parseable issue state (HTTP ${r.status})`),
      ref.source,
    ));
    return;
  }
  const state = r.body.state;
  const drift = issueTrackerDrift(ref, state);
  if (drift) {
    findings.push(finding('warning', 'XREF_DRIFT', code, locatorDetail(ref, drift), ref.source));
  }
  const labelDrift = issueTrackerLabelDrift(ref, r.body.labels);
  if (labelDrift) {
    findings.push(finding('warning', 'XREF_DRIFT', code, locatorDetail(ref, labelDrift), ref.source));
  }
}

async function resolveForgejoRef(ref, forgejo, findings) {
  const code = ref.citing.code || undefined;
  let r;
  try {
    r = await forgejo.getIssueResult(ref.issue);
  } catch (e) {
    if (e && e.rateLimit) { const x = new Error('ratelimit'); x._rateLimit = true; throw x; }
    // offline / fetch reject / unexpected — per-ref degrade
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `forgejo resolution skipped for ${ref.repo}#${ref.issue}: ${e && e.message ? e.message : e}`),
      ref.source,
    ));
    return;
  }
  if (r.status === 404) {
    findings.push(finding(
      'error', 'XREF_TARGET_MISSING', code,
      locatorDetail(ref, `forgejo ${ref.repo}#${ref.issue} not found (404)`),
      ref.source,
    ));
    return;
  }
  if (r.status < 200 || r.status >= 300) {
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `forgejo ${ref.repo}#${ref.issue} unresolved (HTTP ${r.status})`),
      ref.source,
    ));
    return;
  }
  if (!r.body || (r.body.state !== 'open' && r.body.state !== 'closed')) {
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', code,
      locatorDetail(ref, `forgejo ${ref.repo}#${ref.issue} returned no parseable issue state (HTTP ${r.status})`),
      ref.source,
    ));
    return;
  }
  const drift = issueTrackerDrift(ref, r.body.state);
  if (drift) {
    findings.push(finding('warning', 'XREF_DRIFT', code, locatorDetail(ref, drift), ref.source));
  }
  const labelDrift = issueTrackerLabelDrift(ref, r.body.labels);
  if (labelDrift) {
    findings.push(finding('warning', 'XREF_DRIFT', code, locatorDetail(ref, labelDrift), ref.source));
  }
}

function resolveLocalRef(ref, cwd, findings) {
  const code = ref.citing.code || undefined;
  // Containment guard: repo token must resolve to a direct sibling of cwd.
  // (The grammar already constrains roadmap citations; this also covers the
  // feature.json-link carrier and is belt-and-suspenders against traversal.)
  const parentDir = path.resolve(cwd, '..');
  const citedRoot = path.resolve(parentDir, String(ref.repo || ''));
  // Lexical check first (cheap, rejects obvious traversal / separators).
  let unsafe = !ref.repo || /[\\/]/.test(ref.repo) || ref.repo === '.' || ref.repo === '..'
    || path.dirname(citedRoot) !== parentDir;
  // Canonicalize to defeat a valid-named sibling that is a symlink pointing
  // outside the parent. realpath throws if the path is absent — that is just
  // "target missing", handled by the same finding below.
  if (!unsafe) {
    try {
      const realParent = fs.realpathSync(parentDir);
      const realCited = fs.realpathSync(citedRoot);
      if (path.dirname(realCited) !== realParent) unsafe = true;
    } catch { unsafe = true; }
  }
  if (unsafe) {
    findings.push(finding(
      'error', 'XREF_TARGET_MISSING', code,
      locatorDetail(ref, `local repo token "${ref.repo}" is not a valid sibling directory (missing or escapes the workspace parent)`),
      ref.source,
    ));
    return;
  }
  let resolvedStatus = null;
  try {
    const paths = resolveProjectPaths(citedRoot);
    const fjPath = path.join(paths.features, ref.toCode, 'feature.json');
    if (fs.existsSync(fjPath)) {
      resolvedStatus = JSON.parse(fs.readFileSync(fjPath, 'utf8')).status || null;
    } else {
      // fall back to a ROADMAP row in the cited repo
      const sub = loadValidationContext(citedRoot, {});
      resolvedStatus = sub.roadmapByCode.get(ref.toCode)?.status || null;
    }
  } catch { resolvedStatus = null; }
  if (resolvedStatus === null) {
    findings.push(finding(
      'error', 'XREF_TARGET_MISSING', code,
      locatorDetail(ref, `local ${ref.repo} ${ref.toCode} not found (no feature.json or ROADMAP row)`),
      ref.source,
    ));
    return;
  }
  let drift = null;
  if (ref.expect && resolvedStatus !== ref.expect) {
    drift = `expected ${ref.toCode} to be ${ref.expect} but it is ${resolvedStatus}`;
  } else if (!ref.expect) {
    const s = ref.citing.status;
    if (OPEN_ISH.has(s) && TERMINAL_ISH.has(resolvedStatus) === false && resolvedStatus === 'KILLED') {
      drift = `citing row is ${s} but ${ref.toCode} is KILLED`;
    } else if (TERMINAL_ISH.has(s) && OPEN_ISH.has(resolvedStatus)) {
      drift = `citing row is ${s} but ${ref.toCode} is still ${resolvedStatus}`;
    }
  }
  if (drift) {
    findings.push(finding('warning', 'XREF_DRIFT', code, locatorDetail(ref, drift), ref.source));
  }
}

/**
 * Read-only external-reference resolution. Extends validateProject; never
 * writes any file or issue. Gated: full network resolution only when
 * options.external / COMPOSE_XREF_ONLINE=1 / compose.json xref.prePushOnline.
 * Degrade contract (spec §6): every resolution failure is a WARNING
 * (XREF_RESOLUTION_SKIPPED), never an error, never aborts the run.
 */
async function runExternalRefChecks(ctx, findings, options = {}) {
  const cfg = readProjectConfig(ctx.cwd);
  const citingWorkspaceId = resolveCitingWorkspaceId(ctx.cwd, options, cfg);
  const refs = collectExternalRefs(ctx, citingWorkspaceId, findings);
  if (refs.length === 0) return;

  const gateOn = xrefGateOn(options, cfg);
  let noTokenAggregated = false;
  let githubShortCircuited = false;
  let forgejoNoTokenAggregated = false;
  let forgejoShortCircuited = false;

  for (const ref of refs) {
    const code = ref.citing.code || undefined;
    try {
      if (ref.provider === 'local') {
        resolveLocalRef(ref, ctx.cwd, findings);
        continue;
      }
      if (URL_CLASS.has(ref.provider)) {
        findings.push(finding(
          'info', 'XREF_URL_UNCHECKED', code,
          locatorDetail(ref, `${ref.provider} pointer recorded, not status-resolved: ${ref.url}`),
          ref.source,
        ));
        continue;
      }
      if (ref.provider === 'github') {
        if (!gateOn) {
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `github ${ref.repo}#${ref.issue} not resolved (network off; pass --external / COMPOSE_XREF_ONLINE=1)`),
            ref.source,
          ));
          continue;
        }
        if (githubShortCircuited) {
          // An aggregate XREF_RESOLUTION_SKIPPED (no-token or rate-limit) was
          // already emitted for the whole github batch — skip the rest
          // silently rather than double-counting with a per-ref warning
          // (and a wrong reason string for the no-token case).
          continue;
        }
        let gh;
        try {
          gh = new GitHubApi(
            { repo: ref.repo, auth: options.githubAuth || { tokenEnv: 'GITHUB_TOKEN' } },
            options.githubTransport || null,
          );
        } catch (e) {
          if (e && e.name === 'TrackerConfigError' && e.detail && e.detail.missing === 'token') {
            if (!noTokenAggregated) {
              noTokenAggregated = true;
              findings.push(finding(
                'warning', 'XREF_RESOLUTION_SKIPPED', undefined,
                'github external refs skipped: no GitHub token (set tracker auth or `gh auth login`)',
                'xref',
              ));
            }
            githubShortCircuited = true;
            continue;
          }
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `github client init failed: ${e && e.message ? e.message : e}`),
            ref.source,
          ));
          continue;
        }
        try {
          await resolveGithubRef(ref, gh, findings);
        } catch (e) {
          if (e && e._rateLimit) {
            githubShortCircuited = true;
            findings.push(finding(
              'warning', 'XREF_RESOLUTION_SKIPPED', undefined,
              'github external refs skipped: GitHub rate-limited (remaining github refs not resolved this run)',
              'xref',
            ));
            continue;
          }
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `github resolution error: ${e && e.message ? e.message : e}`),
            ref.source,
          ));
        }
        continue;
      }
      if (ref.provider === 'forgejo') {
        if (!gateOn) {
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `forgejo ${ref.repo}#${ref.issue} not resolved (network off; pass --external / COMPOSE_XREF_ONLINE=1)`),
            ref.source,
          ));
          continue;
        }
        if (forgejoShortCircuited) {
          // An aggregate no-token or rate-limit warning already explains why
          // the remaining Forgejo refs were not attempted.
          continue;
        }
        let forgejo;
        try {
          forgejo = new ForgejoApi(
            {
              repo: ref.repo,
              baseUrl: options.forgejoBaseUrl,
              auth: options.forgejoAuth || { tokenEnv: 'COMPOSE_FORGEJO_TOKEN' },
            },
            options.forgejoTransport || null,
          );
        } catch (e) {
          if (e && e.name === 'TrackerConfigError' && e.detail && e.detail.missing === 'token') {
            if (!forgejoNoTokenAggregated) {
              forgejoNoTokenAggregated = true;
              findings.push(finding(
                'warning', 'XREF_RESOLUTION_SKIPPED', undefined,
                'forgejo external refs skipped: no Forgejo token (set COMPOSE_FORGEJO_TOKEN)',
                'xref',
              ));
            }
            forgejoShortCircuited = true;
            continue;
          }
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `forgejo client init failed: ${e && e.message ? e.message : e}`),
            ref.source,
          ));
          continue;
        }
        try {
          await resolveForgejoRef(ref, forgejo, findings);
        } catch (e) {
          if (e && e._rateLimit) {
            forgejoShortCircuited = true;
            findings.push(finding(
              'warning', 'XREF_RESOLUTION_SKIPPED', undefined,
              'forgejo external refs skipped: Forgejo rate-limited (remaining forgejo refs not resolved this run)',
              'xref',
            ));
            continue;
          }
          findings.push(finding(
            'warning', 'XREF_RESOLUTION_SKIPPED', code,
            locatorDetail(ref, `forgejo resolution error: ${e && e.message ? e.message : e}`),
            ref.source,
          ));
        }
        continue;
      }
      // unknown provider that slipped past the grammar — treat as url-class info
      findings.push(finding(
        'info', 'XREF_URL_UNCHECKED', code,
        locatorDetail(ref, `provider "${ref.provider}" not resolvable; recorded only`),
        ref.source,
      ));
    } catch (e) {
      // absolute backstop: a single bad ref never poisons the run
      findings.push(finding(
        'warning', 'XREF_RESOLUTION_SKIPPED', code,
        locatorDetail(ref, `unexpected error resolving ref: ${e && e.message ? e.message : e}`),
        ref.source,
      ));
    }
  }
}

/**
 * COMP-COVERAGE-GATE slice 2 — authorization coverage of Compose's OWN MCP tool
 * surface.
 *
 * Project-scoped, not feature-scoped: it is a property of the installation, not
 * of any one feature, so it is deliberately absent from validateFeature.
 *
 * Pushes its findings into the main `findings` array (so the CLI exit code,
 * --block-on and the REST severity rollup all pick them up with no fork) AND
 * returns the structured section for callers that want the codes and
 * remediations without re-parsing prose.
 *
 * Never throws: a coverage bug must not take down a validate run that is mostly
 * about the workspace.
 *
 * @param {Array} findings — mutated in place
 * @returns {{ findings: Array }}
 */
function runCoverageCheck(findings) {
  try {
    const inventory = loadToolInventory(MCP_TOOL_DEFS);
    const result = checkAuthorizationCoverage({
      inventory,
      registry: canonEntries(),
      policy: { PROFILE_POLICY, PHASE_REFINEMENT },
    });
    for (const f of result.findings) {
      findings.push(finding(f.severity, f.code, null, f.remediation, 'coverage'));
    }
    return result;
  } catch (e) {
    findings.push(finding('warning', 'COVERAGE_CHECK_SKIPPED', null,
      `authorization coverage check skipped (unexpected error): ${e && e.message ? e.message : e}`,
      'coverage'));
    return { findings: [] };
  }
}

export async function validateProject(cwd, options = {}) {
  const ctx = loadValidationContext(cwd, options);
  const findings = [];

  // COMP-PATHS-EXTERNAL: a relocated artifact path may resolve into a parent
  // that does not exist (e.g. the external docs repo isn't checked out). A
  // not-yet-created leaf dir is fine — writers mkdir it — but an unreachable
  // PARENT is a configuration error worth surfacing with the resolved path.
  for (const [key, p] of [['features', ctx.paths.features], ['roadmap', ctx.paths.roadmap]]) {
    const isExternal = path.relative(cwd, p).startsWith('..');
    if (isExternal && !fs.existsSync(path.dirname(p))) {
      findings.push(finding('error', 'CONFIGURED_PATH_UNREACHABLE', null,
        `configured ${key} path parent does not exist: ${path.dirname(p)} (resolved ${key} = ${p})`));
    }
  }

  const allCodes = new Set([
    ...ctx.roadmapByCode.keys(),
    ...ctx.visionByCode.keys(),
    ...ctx.foldersByCode.keys(),
  ]);

  let batch = 0;
  for (const code of allCodes) {
    if (!FEATURE_CODE_RE_STRICT.test(code)) continue;
    // Keep the project index local to this reading. Yield between batches so
    // independent status and monitoring requests can still be served.
    if (++batch % 32 === 0) await new Promise(resolve => setImmediate(resolve));
    validateCode(code);
    // Defer narrative suppression to the single project-level pass below, so the
    // ROADMAP_NARRATIVE_OWNED info finding isn't emitted once per feature (#39).
    const result = validateInContext(cwd, code, ctx, { ...options, _deferNarrative: true });
    findings.push(...result.findings);
  }

  if (ctx.enrolled.fault) findings.push(finding('warning', 'ENROLLED_ROADMAP_UNREADABLE', null, `${ctx.enrolled.fault} Its features were not checked.`));
  runLeftOutRecordCheck(ctx, featureFolderNames(ctx), findings);
  runOrphanFolderCheck(ctx, findings);
  runChangelogReferenceCheck(ctx, findings);
  runJournalIndexDriftCheck(ctx, findings);
  runDuplicatePhaseHeadingCheck(ctx, findings);

  // --- COMP-ROADMAP-RT: roundtrip + hierarchy ---
  if (ctx.featureJsonMode) {
    const features = listFeatures(cwd, ctx.paths.features);
    const roadmapText = fs.existsSync(ctx.paths.roadmap)
      ? readDocument(ctx.paths.roadmap)
      : '';

    for (const f of features) {
      if (!f.phase) {
        findings.push(finding('warning', 'HIERARCHY_DEPTH_INVALID', f.code,
          'feature has no phase — renders ungrouped (depth < 2)'));
      }
    }

    const externalPrefixes = (ctx.externalPrefixes && ctx.externalPrefixes.length)
      ? ctx.externalPrefixes
      : loadExternalPrefixes(cwd);
    const rt = checkRoundtrip(roadmapText, features, { now: '0000-00-00', externalPrefixes });
    if (!rt.fixedPoint) {
      const d = rt.diffs.find((x) => x.kind === 'FIXED_POINT_DIVERGENCE');
      findings.push(finding('error', 'ROUNDTRIP_NOT_FIXED_POINT', undefined,
        `ROADMAP.md is not a generation fixed point: ${d?.detail ?? 'diverges on regen'}`));
    }
    for (const d of rt.diffs.filter((x) => x.kind.startsWith('LOSSLESS_'))) {
      const label = LOSSY_LABELS[d.kind] ?? d.kind;
      findings.push(finding('warning', 'ROADMAP_LOSSY', d.code ?? undefined,
        `${label}${d.detail ? ': ' + d.detail : ''}`));
    }

    const phasesWithFeatures = new Set(features.map((f) => f.phase).filter(Boolean));
    const phaseBlocks = readPhaseBlocks(roadmapText);
    const phaseOverrides = readPhaseOverrides(roadmapText);
    const anchoredPhases = new Set(
      [...readPreservedSectionAnchors(roadmapText).values()].filter(Boolean));
    for (const phaseId of readPhaseOrder(roadmapText)) {
      if (phasesWithFeatures.has(phaseId)) continue;
      const block = phaseBlocks.get(phaseId);
      const hasBody = block && block.split('\n').slice(1).some((l) => l.trim().length > 0);
      if (!hasBody && !anchoredPhases.has(phaseId)) {
        // A dead heading (no rows, no body) is a warning — but if the heading
        // itself carries an active status, it is holding live work in a
        // place that renders nothing: escalate to error.
        const ov = (phaseOverrides.get(phaseId) ?? '').toUpperCase();
        const active = ov.startsWith('IN_PROGRESS') || ov.startsWith('PARTIAL');
        findings.push(finding(active ? 'error' : 'warning', 'ORPHAN_PHASE', undefined,
          `phase "${phaseId}" has no feature.json features and no preserved content`
          + (active ? ' (active status — dead heading holds live work)' : '')));
      }
    }
  }

  try {
    await runExternalRefChecks(ctx, findings, options);
  } catch (e) {
    // Read-only staleness checks must never abort the validator run
    // (spec §6: degrade, never hard-fail). Any unexpected pre-loop failure
    // degrades to a single warning.
    findings.push(finding(
      'warning', 'XREF_RESOLUTION_SKIPPED', undefined,
      `external-reference checks skipped (unexpected error): ${e && e.message ? e.message : e}`,
      'xref',
    ));
  }

  // Narrative-owned workspaces (#39): ROADMAP.md is hand-authored, not driven by
  // feature.json, so every finding that treats a roadmap row as canonical is a
  // false positive. Strip them in one place (robust against new such checks) and
  // record the skip as a single info finding. feature.json↔vision drift is left
  // intact — it doesn't involve the roadmap.
  const coverage = runCoverageCheck(findings);

  return {
    scope: 'project',
    validated_at: nowIso(),
    findings: applyNarrativeSuppression(findings, ctx),
    coverage,
  };
}
