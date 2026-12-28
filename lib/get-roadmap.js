/**
 * get-roadmap.js — COMP-MCP-ROADMAP-READ.
 *
 * Read-only roadmap reader for the compose MCP `get_roadmap` tool. Renders the
 * roadmap from canon (feature.json) WITHOUT writing any file, parses rows via the
 * shared parseRoadmap, and reports a staleness flag vs the on-disk ROADMAP.md.
 *
 * Invariants:
 *   - Never mutates the filesystem (no writeRoadmap / renderRoadmap).
 *   - Narrative-owned workspaces read ROADMAP.md verbatim (no console.warn path),
 *     and are never reported stale (the file IS the canon).
 *   - Row parsing reuses parseRoadmap — no second hand-rolled regex.
 */
import { existsSync, readFileSync } from 'node:fs';

import { join } from 'node:path';
import { capture } from './roadmap-reader/snapshot.js';
import { openForPlanning, selectionCounts } from './roadmap-reader/commitment.js';
import { unresolvedParents } from './roadmap-model.js';
import { listRoadmapFeatures } from './feature-json.js';
import { generateRoadmapFromBase } from './roadmap-gen.js';
import { isNarrativeOwned, statusSource } from './roadmap-config.js';
import { liveRecordsConfig } from './roadmap-live-records.js';
import { parseRoadmap, parseStatusToken } from './roadmap-parser.js';
import { parseRoadmapSections } from './roadmap-sections.js';
import { scopedSource } from './roadmap-reader/scope.js';
import { resolveRoadmapPath, resolveFeaturesPath, loadExternalPrefixes, loadFeaturesDir } from './project-paths.js';
import { readDocument } from './key-files.js';

// Whole `**Last updated:** <date>` line — date-only and per-day, so it is
// stripped (not literal-matched) before drift comparison.
const LAST_UPDATED_RE = /^\*\*Last updated:\*\*.*$/m;

const ACTIVE_STATUSES = new Set(['IN_PROGRESS', 'PARTIAL']);

// Normalized status token -> summary bucket.
const BUCKET = {
  COMPLETE: 'complete',
  IN_PROGRESS: 'active',
  PARTIAL: 'active',
  PLANNED: 'planned',
  BLOCKED: 'blocked',
  PARKED: 'parked',
  SUPERSEDED: 'superseded',
  KILLED: 'killed', // section mode only: emptySummary() has no key, so table mode never counts it
};

function emptySummary() {
  return { complete: 0, active: 0, planned: 0, blocked: 0, parked: 0, superseded: 0 };
}

function stripVolatile(text) {
  return text.replace(LAST_UPDATED_RE, '').trimEnd();
}

/**
 * @param {string} root - Project root.
 * @param {object} [opts]
 * @param {string} [opts.status] - Comma-list status filter applied to active/blocked + rows.
 * @param {string} [opts.phase] - Exact phaseId filter applied to active/blocked + rows.
 * @param {'summary'|'markdown'} [opts.format='summary'] - Omit or include raw markdown.
 * @param {boolean} [opts.check_drift=true] - Compare render vs on-disk ROADMAP.md.
 * @param {number} [opts.limit=50] - Cap on the general `rows` list (emitted only when
 *   a status/phase filter or an explicit limit is supplied — keeps the default call token-safe).
 */
export function getRoadmap(root, opts = {}) {
  const { status, phase, format = 'summary', check_drift = true, limit } = opts ?? {};

  const manifest = scopedSource(root, join(root, '.compose', 'roadmap-portfolio.json'));
  const enrolled = existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).enrollment;
  if (opts.commitment && (!enrolled || !['backlog', 'active'].includes(opts.commitment)))
    throw Error('Select backlog or active on an enrolled roadmap');
  const data = enrolled && capture(root).data;
  const roadmapPath = scopedSource(root, enrolled ? manifest : resolveRoadmapPath(root));
  if (!enrolled) scopedSource(root, resolveFeaturesPath(root));
  const onDisk = !enrolled && existsSync(roadmapPath) ? readDocument(roadmapPath) : '';
  const narrative = !enrolled && isNarrativeOwned(root);
  const diagnostics = [];
  const featuresDir = !enrolled && loadFeaturesDir(root);
  const features = enrolled ? [] : listRoadmapFeatures(root, featuresDir, (d) => diagnostics.push(d));
  const byCode = new Map(features.map((item) => [item.code, item]));
  const orphaned = unresolvedParents(features);
  for (const [code, parent] of orphaned) diagnostics.push({ code, parent, reason: 'unresolved-parent' });
  const external = enrolled ? [] : loadExternalPrefixes(root);
  const diskRows = enrolled
    ? []
    : parseRoadmap(onDisk, { sourceLines: true, readPlanReferences: narrative }).filter(
        (row) => !row.code.startsWith('_anon_') && !external.some((prefix) => row.code.startsWith(prefix)),
      );
  for (const { code, status: table } of diskRows) {
    const record = byCode.get(code);
    if (!record?.status) diagnostics.push({ code, reason: 'table-only', table });
    else if (record.status !== table)
      diagnostics.push({ code, reason: 'status-mismatch', table, record: record.status });
  }
  const markdown = enrolled
    ? data.features
        .map(
          (r) => '### ' + r.code + ' ' + r.title + '\n' + r.status + (openForPlanning(r) ? ' · ' + r.commitment : ''),
        )
        .join('\n\n')
    : narrative
      ? onDisk
      : generateRoadmapFromBase(onDisk, features, { cwd: root, featuresDir, suppressDrift: true });
  const source = enrolled ? 'enrolled' : narrative ? 'narrative' : 'rendered';
  let rows = enrolled
    ? data.features.map((r) => ({ ...r, phaseId: r.parent, description: r.title }))
    : parseRoadmap(markdown, { readPlanReferences: narrative });
  if (!enrolled && !narrative) {
    const known = new Set(rows.map((row) => row.code));
    for (const row of diskRows)
      if (!known.has(row.code)) {
        rows.push(row);
        known.add(row.code);
      }
  }

  // Filing the first feature can add a table to a handwritten plan. Read
  // headings from the original file even when the renderer emitted rows.
  let sectionMode = null;
  if (!enrolled) {
    const sec = parseRoadmapSections(onDisk);
    if (sec.entries.length > 0) {
      const named = rows.filter(row => row.code && !row.code.startsWith('_anon_'));
      const tables = new Map(named.map(row => [row.code, row]));
      const headings = new Set(sec.entries.map(row => row.code));
      const takeRecord = statusSource(root) === 'record';
      const tableRecords = !narrative && liveRecordsConfig(root)?.mixedTables !== 'narrative';
      const sections = sec.entries.map(entry => {
        const record = byCode.get(entry.code);
        const table = tables.get(entry.code);
        if (!record && table && table.status !== entry.status)
          diagnostics.push({ code: entry.code, reason: 'heading-table-mismatch', table: table.status, heading: entry.status });
        const selected = record && (takeRecord || (tableRecords && table)) ? record.status : entry.status;
        return { ...entry, status: selected ?? entry.status };
      });
      rows = [...sections, ...named.filter(row => !headings.has(row.code))];
      sectionMode = { rejects: sec.rejects.length };
    }
  }

  // Summary counts over ALL rows (anonymous included).
  const summary = emptySummary();
  if (sectionMode || enrolled) summary.killed = 0;
  for (const r of rows) {
    const bucket = BUCKET[parseStatusToken(r.status)];
    if (bucket && bucket in summary) summary[bucket]++;
  }

  // active/blocked lists exclude anonymous rows. parseRoadmap rewrites
  // codeless rows to `_anon_${position}` (roadmap-parser.js), so filter on that
  // prefix — not the raw '—' glyph, which never reaches us.
  const named = rows.filter((r) => r.code && !r.code.startsWith('_anon_'));

  // Retain historical terminal labels without treating them as canonical write tokens.
  const displayStatus = (value) =>
    parseStatusToken(value) ?? (['DONE', 'SHIPPED', 'LANDED'].includes(value) ? value : null);
  const matchFilter = (r) => {
    if (opts.commitment && (!openForPlanning(r) || r.commitment !== opts.commitment)) return false;
    if (status) {
      const wanted = status.split(',').map((s) => s.trim().toUpperCase());
      if (!wanted.includes(displayStatus(r.status))) return false;
    }
    if (phase && r.phaseId !== phase) return false;
    return true;
  };
  const pick = (r) => ({
    code: r.code,
    description: r.description,
    status: displayStatus(r.status),
    phaseId: r.phaseId,
    ...(orphaned.has(r.code) ? { declaredParent: orphaned.get(r.code) } : {}),
    ...(enrolled ? { project: r.project, commitment: openForPlanning(r) ? r.commitment : null } : {}),
  });

  const active = named
    .filter((r) => ACTIVE_STATUSES.has(parseStatusToken(r.status)))
    .filter(matchFilter)
    .map(pick);
  const blocked = named
    .filter((r) => parseStatusToken(r.status) === 'BLOCKED')
    .filter(matchFilter)
    .map(pick);

  const out = { source, path: roadmapPath, summary, active, blocked };
  if (diagnostics.length) out.diagnostics = diagnostics;
  if (enrolled) {
    out.selection = selectionCounts(rows);
    out.archived = data.references.length;
    out.revision = data.revision;
  }
  if (sectionMode) {
    out.parseMode = 'sections';
    out.rejectsTotal = sectionMode.rejects;
  }

  // General filtered rows list — emitted only when the caller signals intent via a
  // status/phase filter or an explicit limit. This is what lets `/roadmap next` read
  // the PLANNED list structured instead of re-parsing the markdown. The no-arg summary
  // call stays token-safe (no rows key). Anonymous rows are excluded, same as the lists.
  const wantsRows = opts.commitment != null || status != null || phase != null || limit != null;
  if (wantsRows) {
    // Resolve the row cap with predictable semantics for malformed input: a finite
    // number is floored and clamped to >= 0 (so limit:-1 → 0 rows, limit:1.5 → 1),
    // never silently widened. Anything non-finite (no limit, just a status/phase
    // filter) falls back to the default 50.
    const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 50;
    const matched = named.filter(matchFilter).map(pick);
    out.rowsTotal = matched.length;
    out.rows = matched.slice(0, cap);
    out.rowsTruncated = matched.length > cap;
  }

  if (check_drift) {
    if (enrolled) {
      out.stale = data.importSummary.sourceChanged;
      if (out.stale) out.drift = 'The legacy roadmap changed after enrollment. Review it separately.';
    } else if (narrative) {
      out.stale = false; // the content IS the file
    } else {
      const drifted = stripVolatile(markdown) !== stripVolatile(onDisk);
      out.stale = drifted;
      if (drifted) {
        out.drift = 'ROADMAP.md differs from the feature.json render (run validate_project --fix to reconcile)';
      }
    }
  }

  if (format === 'markdown') out.markdown = markdown;

  return out;
}
