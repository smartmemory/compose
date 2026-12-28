/**
 * migrate-roadmap.js — One-time migration from ROADMAP.md to feature.json files.
 *
 * Reads the existing ROADMAP.md, extracts feature entries using roadmap-parser,
 * and creates feature.json files for each real (non-anonymous) feature.
 */

import { existsSync } from 'fs';
import { parseRoadmap } from './roadmap-parser.js';
import { readFeature, unreadableRecord, writeFeature } from './feature-json.js';
import { loadFeaturesDir, resolveRoadmapPath } from './project-paths.js';
import { readDocument } from './key-files.js';
import { localDay } from './local-day.js';

/**
 * Migrate ROADMAP.md entries to feature.json files.
 *
 * @param {string} cwd - Project root
 * @param {object} [opts]
 * @param {string} [opts.featuresDir] - Relative features path
 * @param {boolean} [opts.dryRun] - Print what would be created without writing
 * @param {boolean} [opts.overwrite] - Overwrite existing feature.json files
 * @param {string[]} [opts.externalPrefixes] - Code prefixes for features owned by
 *   OTHER projects (cross-project references). Entries whose code matches any
 *   prefix are skipped entirely — no feature.json is created — and recorded in
 *   the returned `skippedExternal` array.
 * @returns {{ created: string[], skipped: string[], updated: string[], skippedExternal: string[], unreadable: string[] }}
 */
/** A non-empty roadmap the table parser reads as zero named features (SM-ROADMAP-RECORDS-1). */
export class RoadmapNoFeaturesError extends Error {
  constructor(path, chars, anonRows) {
    super(`roadmap migrate: 0 named features parsed from ${path} (${chars} chars, ${anonRows} table rows, all anonymous); ` +
      'nothing written. A section-style (narrative) roadmap is read by `compose roadmap read`.');
    this.code = 'ROADMAP_NO_FEATURES';
  }
}

export function migrateRoadmap(cwd, opts = {}) {
  // COMP-MCP-MIGRATION-2-1: honor `paths.features` override so backfill
  // writes under the configured root rather than the hardcoded default.
  const featuresDir = opts.featuresDir ?? loadFeaturesDir(cwd);
  const externalPrefixes = opts.externalPrefixes ?? [];
  const isExternal = (code) => externalPrefixes.some((p) => code.startsWith(p));
  const roadmapPath = resolveRoadmapPath(cwd);

  if (!existsSync(roadmapPath)) {
    throw new Error(`No ROADMAP.md found at ${roadmapPath}`);
  }

  const text = readDocument(roadmapPath);
  const entries = parseRoadmap(text);
  // SM-ROADMAP-RECORDS-1 (COMP-ROADMAP-SILENT): zero named features from a non-empty roadmap is an error, never a
  // silent exit 0. A narrative (section-style) roadmap parses as anonymous rows only; point at the reader that reads it.
  const named = entries.filter((e) => !e.code.startsWith('_anon_'));
  if (text.trim().length > 0 && named.length === 0) {
    throw new RoadmapNoFeaturesError(roadmapPath, text.length, entries.length);
  }

  const created = [];
  const skipped = [];
  const updated = [];
  const skippedExternal = [];
  const unreadable = []; // the file is there and cannot be read: it is kept, and named

  for (const entry of entries) {
    // Skip anonymous entries
    if (entry.code.startsWith('_anon_')) continue;

    // Skip cross-project references — owned by another project, present here
    // only as a roadmap reference. Never create a feature.json for these.
    if (isExternal(entry.code)) {
      skippedExternal.push(entry.code);
      continue;
    }

    const fault = unreadableRecord(cwd, entry.code, featuresDir);
    if (fault) {
      unreadable.push(fault);
      continue;
    }

    const existing = readFeature(cwd, entry.code, featuresDir);

    if (existing && !opts.overwrite) {
      skipped.push(entry.code);
      continue;
    }

    // Extract phase name (strip milestone nesting for clean grouping)
    const phase = extractPhase(entry.phaseId);

    const feature = {
      code: entry.code,
      description: entry.description,
      phase,
      position: entry.position,
      ...(existing ?? {}),
      // Always update status from ROADMAP (source of truth during migration)
      status: entry.status,
    };

    // Set created date if new
    if (!feature.created) {
      feature.created = localDay();
    }

    // COMP-COMPLETION-GATE slice 3 (AC-17, path 13): the migration legitimately
    // copies historical COMPLETE rows into feature.json — it transcribes a
    // completion that already happened, it does not mint one. The exemption is
    // NAMED and LOGGED per write and covers BOTH branches: an existing file
    // (`--overwrite`) and a missing one (created without it — §2.7 round 2
    // finding 7: an exemption keyed on --overwrite alone would leave the
    // create path as an unlogged bypass). `writeFeature` is the raw file
    // primitive; this callsite is on the completion-write allowlist.
    if (feature.status === 'COMPLETE') {
      console.warn(
        `[migrate-roadmap] migration exemption (${existing ? 'overwrite' : 'create'}): writing ` +
        `${entry.code} as COMPLETE from its ROADMAP row without a completion record — ` +
        `ROADMAP is the source of truth during migration.`,
      );
    }
    if (opts.dryRun) {
      console.log(`${existing ? 'update' : 'create'}: ${featuresDir}/${entry.code}/feature.json`);
    } else {
      writeFeature(cwd, feature, featuresDir);
    }

    if (existing) {
      updated.push(entry.code);
    } else {
      created.push(entry.code);
    }
  }

  return { created, skipped, updated, skippedExternal, unreadable };
}

/**
 * Clean up phase ID from the parser (strip milestone nesting).
 * "STRAT-1: Stratum Process Engine + Compose MVP > Milestone 2: Headless Compose Runner"
 *  → "STRAT-1: Stratum Process Engine + Compose MVP"
 */
export function extractPhase(phaseId) {
  if (!phaseId) return null;
  // Use the top-level phase, not the milestone
  const parts = phaseId.split(' > ');
  return parts[0].trim();
}