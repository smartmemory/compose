/**
 * roadmap-gen.js — Generate ROADMAP.md from feature.json files.
 *
 * feature.json is the source of truth. ROADMAP.md is a rendered view.
 */

import { existsSync } from 'fs';
import { changesHold, protectSweep } from './build-all-holds.js';
import { replaceRoadmap } from './replace-file.js';
import { preserveRoadmap } from './roadmap-reader/legacy-access.js';
import { listFeatures, listRoadmapFeatures, positionSortKey } from './feature-json.js';
import { join } from 'path';
import { parseStatusToken, parseRoadmap, splitRoadmapCells } from './roadmap-parser.js';
import { loadFeaturesDir, resolveRoadmapPath } from './project-paths.js';
import { readPhaseOverrides, readPreservedSections, cutPhases } from './roadmap-preservers.js';
import { headingFeature, statusOverride } from './roadmap-heading.js';
import { codeOf, firstFeatureTable, ownCells } from './roadmap-tables.js';
import { assertTextKept } from './roadmap-residue.js';
import { emitDrift } from './roadmap-drift.js';
import { isNarrativeOwned, narrativeOwnedMessage, statusSource } from './roadmap-config.js';
import { changeWrittenEntry, hasWrittenPlace, writtenEntries } from './roadmap-written.js';
import { syncSectionStatus } from './roadmap-narrative-read.js';
import { readDocument } from './key-files.js';
import { localDay } from './local-day.js';

// Escape literal pipes in free-text table cells so they don't break markdown
// column splitting. Symmetric with the unescape in roadmap-parser.js /
// roadmap-preservers.js (split on unescaped `|`, then restore `\|` → `|`).
// Only applied to description/item cells — #/code/status never contain pipes.
const escCell = (s) => String(s ?? '').replace(/\|/g, '\\|');

const STATUS_ORDER = ['IN_PROGRESS', 'PARTIAL', 'PLANNED', 'COMPLETE', 'SUPERSEDED', 'PARKED'];

/**
 * Compute the aggregate status for a phase based on its features.
 */
function phaseStatus(features) {
  const statuses = new Set(features.map(f => f.status));
  if (statuses.size === 1) return [...statuses][0];
  if (statuses.has('IN_PROGRESS') || statuses.has('PARTIAL')) return 'PARTIAL';
  if (statuses.has('PLANNED') && statuses.has('COMPLETE')) return 'PARTIAL';
  return 'PLANNED';
}

/**
 * Pure transform: merge a features array into a base ROADMAP.md text string
 * and return the resulting text. No filesystem access.
 *
 * @param {string} baseText - The existing ROADMAP.md content (empty string for a fresh file)
 * @param {Array} features - Feature objects (as returned by listFeatures)
 * @param {object} [opts]
 * @param {string} [opts.projectName] - Project name for default preamble
 * @param {string} [opts.projectDescription] - Project description for default preamble
 * @param {string} [opts.cwd] - Used only for drift emission (optional; defaults to '')
 * @param {string} [opts.featuresDir] - Passed through to buildKeyDocs (optional)
 * @param {string} [opts.now] - ISO date (YYYY-MM-DD) for the 'Last updated' line; defaults to today. Inject for deterministic output.
 * @param {boolean} [opts.suppressDrift] - When true, skip emitDrift side effects (used by the pure roundtrip checker).
 * @returns {string} - Merged ROADMAP.md content
 */
export function generateRoadmapFromBase(baseText, features, opts = {}) {
  const text = baseText ?? '';
  // Deliberately generated pairs still get both parts. A hand-written entry
  // with a separate record is complete without an extra generated row.
  const written = writtenEntries(text);
  // A protected row is not ours to render, but its phase still has open work.
  const allFeatures = opts.heldFeatures?.length ? features.concat(opts.heldFeatures) : features;
  if (written.size) {
    const generated = features.filter(record => !hasWrittenPlace(record, written));
    if (features.length && !generated.length) return text;
    features = generated;
  }
  // The line ends of the file stay as they are.
  if (!/\r\n/.test(text)) return render(text, features, opts, allFeatures);
  return render(text.replaceAll('\r\n', '\n'), features, opts, allFeatures).replaceAll('\n', '\r\n');
}

function render(existingText, features, opts, allFeatures) {
  const cwd = opts.cwd ?? '';
  const featuresDir = opts.featuresDir ?? 'docs/features';

  const source = cutPhases(existingText);
  const preamble = readPreamble(opts, source);
  const overrides = readPhaseOverrides(existingText);
  const preserved = readPreservedSections(existingText);
  const sourcePhaseOrder = source.phases.map(({ title }) => title);
  // Everything between two headings, preserved sections included, stays where it stands. Only the table is made new.
  // Of a group that is there twice the last one stays, with the preserved sections of the others.
  const phaseBlocks = new Map();
  for (const phase of source.phases) phaseBlocks.set(phase.title, withSections(blockOf(source, phase), phaseBlocks.get(phase.title)));

  // Group by phase. Phase-less features fall into the conventional `Features`
  // bucket — the SAME phase identity a curated `## Features` source section
  // parses to — so they MERGE into one section instead of being emitted as a
  // second, hardcoded `## Features` heading alongside the source block (BUG-26).
  function groupByPhase(records) {
    const groups = new Map();
    for (const record of records) {
      const phase = record.phase || 'Features';
      if (!groups.has(phase)) groups.set(phase, []);
      groups.get(phase).push(record);
    }
    return groups;
  }

  // A written feature needs no new row, but its work still counts in the phase.
  const phases = groupByPhase(features);
  const totals = allFeatures === features ? phases : groupByPhase(allFeatures);
  const registered = new Set(features.map(feature => feature.code));
  const named = new Map(features.filter(f => !f.items?.length).map(f => [f.code, f.status]));
  const sections = [preamble.trimEnd()];

  // Build merged phase order: source order first (preserves curated sequencing
  // for empty/legacy phases that have no feature.json), then any feature.json
  // phases not yet in source (truly new phases) sorted by feature position.
  //
  // Dedupe by phase identity (first occurrence wins). A phaseId is a section
  // identity; the same `## ` heading appearing twice in source is the
  // duplicate-section bug, not two distinct phases. Without this dedupe the
  // emit loop below pushes an anon-phase block once per occurrence, so regen
  // is a fixed point on duplicates (2x stays 2x forever) rather than a
  // converger — a duplicate introduced once becomes permanent and survives
  // hand-collapse on the next regen. Deduping makes regen self-healing:
  // 4x/2x/1x source all converge to 1x output.
  const orderedPhaseIds = [...new Set(sourcePhaseOrder)];
  const seenInSource = new Set(sourcePhaseOrder);
  const newPhases = [...phases.keys()].filter(p => !seenInSource.has(p));
  // Range-tolerant numeric key (same as listFeatures' sort) so a new phase whose
  // features carry ranged-string positions ("92–95") still orders numerically
  // instead of collapsing to a NaN comparator.
  newPhases.sort((a, b) => {
    const minA = Math.min(...phases.get(a).map(f => positionSortKey(f.position)));
    const minB = Math.min(...phases.get(b).map(f => positionSortKey(f.position)));
    return minA - minB;
  });
  orderedPhaseIds.push(...newPhases);

  // Render each phase. Phases with feature.json features render their tables;
  // phases that exist only in source (override + anon rows) render heading + anon rows.
  for (const phase of orderedPhaseIds) {
    const phaseFeatures = phases.get(phase) ?? [];
    const original = overrides.get(phase);
    const status = named.get(headingFeature(phase));
    // A heading naming a feature carries the same status as its row,
    // even if the row was moved elsewhere. Keep the writer's explanation.
    const override = statusOverride(original, status);

    if (phaseFeatures.length === 0) {
      // No feature.json features for this phase. Splice the original phase
      // block verbatim — preserves heading override + intro prose + table
      // (anon rows) + exit text. If the source has no block (truly new phase
      // with no source counterpart and no features), skip.
      const { lines, open } = phaseBlocks.get(phase);
      if (override !== original) {
        const at = lines[0].lastIndexOf(original);
        if (at >= 0) lines[0] = lines[0].slice(0, at) + override + lines[0].slice(at + original.length);
      }
      // A feature may have moved to a different phase while this source-only
      // block still carries its old row. Keep all prose and unregistered work.
      const table = firstFeatureTable(lines, open, registered);
      const moved = (line, i) => table && i > table.start && i < table.end && registered.has(codeOf(splitRoadmapCells(line)[table.columns.codeCol]));
      sections.push(lines.filter((line, i) => !moved(line, i)).join('\n'));
      continue;
    }

    // Typed phase: render from feature.json with override + anon-row interleave.
    const rollupStatus = phaseStatus(totals.get(phase));
    let headingStatus = rollupStatus;
    if (override) {
      const overrideToken = parseStatusToken(override);
      if (overrideToken && overrideToken !== rollupStatus) {
        if (cwd && !opts.suppressDrift) emitDrift(cwd, { phaseId: phase, override, computed: rollupStatus });
      }
      // Override always wins. We can't reliably distinguish curated overrides
      // from previously-auto-generated rollups without explicit marking, so
      // we preserve all overrides and let drift detection surface divergence.
      headingStatus = override;
    }
    const sourceBlock = phaseBlocks.get(phase);
    if (sourceBlock) {
      // Splice regenerated table into the source block so curated prose
      // (intro paragraph, exit text, links) survives.
      sections.push(spliceTableIntoBlock(sourceBlock, phase, headingStatus, phaseFeatures, registered, opts.repairStatusNotes));
    } else {
      // Truly new phase (no source counterpart): synthesize from scratch.
      sections.push(renderPhase(phase, headingStatus, phaseFeatures));
    }
  }

  // (Phase-less features are now grouped under the `Features` phase above and
  // rendered by the main phase loop — no separate ungrouped emission. See BUG-26.)

  // Key documents auto-gen is suppressed when a `key-documents` preserved-section exists.
  // The preserved section already carries the curated content (including external links).
  if (!preserved.has('key-documents')) {
    const keyDocs = buildKeyDocs(features, featuresDir);
    if (keyDocs) sections.push(keyDocs);
  }

  // An entry from `roadmap file` also has a section with its own status word. The record decides both.
  const filed = new Map(features.filter(f => f.source === 'roadmap-narrative').map(f => [f.code, f.status]));
  const text = sections.join('\n\n---\n\n') + '\n';
  return filed.size ? syncSectionStatus(text, filed) : text;
}

/**
 * Generate ROADMAP.md content from feature.json files.
 *
 * @param {string} cwd - Project root
 * @param {object} [opts]
 * @param {string} [opts.featuresDir] - Relative path to features dir
 * @param {string} [opts.projectName] - Project name for header
 * @param {string} [opts.projectDescription] - Project description for header
 * @param {string} [opts.now] - ISO date (YYYY-MM-DD) for the 'Last updated' line; defaults to today. Inject for deterministic output.
 * @returns {string} - Generated ROADMAP.md content
 */
export function generateRoadmap(cwd, opts = {}) {
  const roadmapPath = resolveRoadmapPath(cwd);
  const existingText = existsSync(roadmapPath) ? readDocument(roadmapPath) : '';

  // Narrative-owned workspace: ROADMAP.md is hand-authored. Return it verbatim
  // rather than regenerating from feature.json (#39).
  if (isNarrativeOwned(cwd)) {
    console.warn(narrativeOwnedMessage(cwd));
    return existingText;
  }

  const featuresDir = opts.featuresDir ?? loadFeaturesDir(cwd);
  const features = listRoadmapFeatures(cwd, featuresDir);

  const now = opts.now ?? localDay();
  return generateRoadmapFromBase(existingText, features, { ...opts, cwd, featuresDir, now });
}

/**
 * Read the preamble (everything before the first ## Phase/Feature section)
 * from an existing ROADMAP.md, or generate a default one.
 */
function readPreamble(opts, { lines, first }) {
  if (first > 0) {
    // A possible `---` right before the first phase belongs to the join of the sections, not to the preamble.
    const stripped = lines.slice(0, first).join('\n').trimEnd().replace(/\n---\s*$/, '').trimEnd();
    if (stripped.length > 0) return stripped;
  }

  // Default preamble
  const name = opts.projectName ?? 'Project';
  const desc = opts.projectDescription ?? '';
  const today = opts.now ?? localDay();
  return `# ${name} Roadmap

${desc ? desc + '\n\n' : ''}<!-- Generated from feature.json — do not edit manually -->
<!-- Run: compose roadmap generate -->

**Last updated:** ${today}

---

## Roadmap Conventions

- **Status:** \`PLANNED\` | \`IN_PROGRESS\` | \`PARTIAL\` | \`COMPLETE\` | \`SUPERSEDED\` | \`PARKED\`
- Items are numbered sequentially. Never reuse a number.
- Cross-reference stable IDs (e.g. \`FEAT-1\`) not section headings.`;
}

/** The lines of one phase, without the separator before the next one, and which of them are text of the roadmap. */
function blockOf({ lines, open }, { start, end, kept }) {
  const blank = () => { while (end > start && lines[end - 1].trim() === '') end--; };
  blank();
  if (lines[end - 1].trim() === '---') { end--; blank(); }
  return { lines: lines.slice(start, end), open: open.slice(start, end), sections: kept.map((s) => ({ start: s.start - start, end: s.end - start })) };
}

/** A block with the preserved sections of an earlier block of the same name that it does not hold itself. */
function withSections(block, earlier) {
  for (const { start, end } of earlier?.sections ?? []) {
    const section = earlier.lines.slice(start, end);
    if (block.sections.some((own) => block.lines.slice(own.start, own.end).join('\n') === section.join('\n'))) continue;
    block.sections.push({ start: block.lines.length + 1, end: block.lines.length + 1 + section.length });
    block.lines.push('', ...section);
    block.open.push(true, ...section.map(() => false));
  }
  return block;
}

/**
 * Splice a regenerated table into a source phase block so curated prose
 * (intro paragraph, exit text, doc links) survives a no-op regen.
 *
 * Strategy: the source block is `<heading>\n\n<prose>\n\n<table>\n\n<trailing>`.
 * Find the first table that lists features (a person's own table, a table in a code block or in a preserved section is none), replace heading line with the override/rollup-aware version,
 * replace the table portion with a freshly rendered one, keep everything else.
 */
function spliceTableIntoBlock({ lines, open, sections }, phaseName, headingStatus, features, registered, repairStatusNotes) {
  const table = firstFeatureTable(lines, open, registered);

  // Replace heading line (always lines[0] for a phase block).
  const headingLine = `## ${phaseName} — ${headingStatus}`;

  if (!table) {
    // No existing table — append the new one after the existing prose, before a preserved section.
    const kept = sections[0]?.start ?? lines.length;
    const before = [headingLine, ...lines.slice(1, kept)];
    if (before.at(-1).trim() !== '') before.push('');
    const after = lines.slice(kept);
    return [...before, ...renderTableLines(features, []), ...(after.length ? ['', ...after] : [])].join('\n');
  }

  return [headingLine, ...lines.slice(1, table.start), ...renderTable(features, table, lines, registered, repairStatusNotes), ...lines.slice(table.end)].join('\n');
}

/** The table made new. Rows without a record stay as they are, and so do own columns and the words beside a status. */
function renderTable(features, { start, header, columns, rows }, lines, registered, repairStatusNotes) {
  const anonRows = [], old = new Map();
  let predecessorCode = null;
  for (const { line, cells } of rows) {
    const code = codeOf(cells[columns.codeCol]);
    if (!registered.has(code)) { anonRows.push({ rawLine: line, predecessorCode }); continue; }
    predecessorCode = code;
    old.set(code, cells);
  }
  const single = !features.some((f) => f.items?.length);
  const own = [...old.values()].some((cells) => ownCells(cells, columns).length) || columns.own.length > 0;
  const keepCodeHeader = header[0] === '#' && header[1]?.toLowerCase() === 'code';
  if (!single || (!own && !keepCodeHeader)) return renderTableLines(features, anonRows);
  const status = (f, cell = '') => {
    if (parseStatusToken(cell.replace(/\*\*/g, ''))) return cell.replace(/[A-Za-z_]+/, f.status);
    // Only explicit regeneration repairs an unrecognized cell. Keep the
    // original wording as a note, so a later pass changes just the status.
    return repairStatusNotes && cell && !/^[—-]$/.test(cell) ? f.status + ' ' + cell : f.status;
  };
  const row = (f) => {
    const cells = old.get(f.code) ?? header.map(() => '');
    const next = header.map((name, i) => {
      if (i === columns.codeCol) return f.code;
      if (i === columns.descCol) return f.description ?? '';
      if (i === columns.statusCol) return status(f, cells[i]);
      return name === '#' ? f.position ?? '—' : cells[i] ?? '';
    });
    return `| ${next.map(escCell).join(' | ')} |`;
  };
  return renderTableLines(features, anonRows, { head: [lines[start], `|${header.map(() => '---').join('|')}|`], row });
}

/**
 * Render the table portion (header + divider + rows) for a phase. Anon rows
 * interleave by predecessorCode rules.
 */
function renderTableLines(features, anonRows, own = null) {
  const hasSubItems = features.some(f => f.items && f.items.length > 0);
  const lines = [];

  const anonByPredecessor = new Map();
  for (const row of anonRows) {
    const arr = anonByPredecessor.get(row.predecessorCode) ?? [];
    arr.push(row.rawLine);
    anonByPredecessor.set(row.predecessorCode, arr);
  }
  const emitAnonAfter = (code) => {
    for (const raw of anonByPredecessor.get(code) ?? []) lines.push(raw);
    anonByPredecessor.delete(code);
  };

  if (own) {
    lines.push(...own.head);
    emitAnonAfter(null);
    for (const f of features) {
      lines.push(own.row(f));
      emitAnonAfter(f.code);
    }
  } else if (hasSubItems) {
    lines.push('| # | Feature | Item | Status |');
    lines.push('|---|---------|------|--------|');
    emitAnonAfter(null);
    for (const f of features) {
      if (f.items && f.items.length > 0) {
        for (const item of f.items) {
          const num = item.position ?? '—';
          const desc = escCell(item.description ?? '');
          const st = item.status ?? f.status;
          lines.push(`| ${num} | ${f.code} | ${desc} | ${st} |`);
        }
      } else {
        const num = f.position ?? '—';
        lines.push(`| ${num} | ${f.code} | ${escCell(f.description)} | ${f.status} |`);
      }
      emitAnonAfter(f.code);
    }
  } else {
    lines.push('| # | Feature | Description | Status |');
    lines.push('|---|---------|-------------|--------|');
    emitAnonAfter(null);
    for (const f of features) {
      const num = f.position ?? '—';
      const desc = escCell(f.description ?? '');
      lines.push(`| ${num} | ${f.code} | ${desc} | ${f.status} |`);
      emitAnonAfter(f.code);
    }
  }

  // Leftovers (predecessor deleted) — append at end of table.
  for (const [, leftover] of anonByPredecessor) {
    for (const raw of leftover) lines.push(raw);
  }

  return lines;
}

function renderPhase(phaseName, status, features, anonRows = []) {
  const lines = [`## ${phaseName} — ${status}`, ''];

  // Phase description from the first feature's phaseDescription if available
  const desc = features[0]?.phaseDescription;
  if (desc) {
    lines.push(desc, '');
  }

  // Determine table columns based on whether features have sub-items
  const hasSubItems = features.some(f => f.items && f.items.length > 0);

  // Index anon rows by predecessorCode for interleave.
  const anonByPredecessor = new Map();
  for (const row of anonRows) {
    const key = row.predecessorCode; // null = head-of-table
    const arr = anonByPredecessor.get(key) ?? [];
    arr.push(row.rawLine);
    anonByPredecessor.set(key, arr);
  }
  const emitAnonAfter = (code) => {
    for (const raw of anonByPredecessor.get(code) ?? []) lines.push(raw);
    anonByPredecessor.delete(code);
  };

  if (hasSubItems) {
    // Expanded: one row per sub-item
    lines.push('| # | Feature | Item | Status |');
    lines.push('|---|---------|------|--------|');
    emitAnonAfter(null); // any head-of-table anon rows
    for (const f of features) {
      if (f.items && f.items.length > 0) {
        for (const item of f.items) {
          const num = item.position ?? '—';
          const desc = escCell(item.description ?? '');
          const st = item.status ?? f.status;
          lines.push(`| ${num} | ${f.code} | ${desc} | ${st} |`);
        }
      } else {
        const num = f.position ?? '—';
        lines.push(`| ${num} | ${f.code} | ${escCell(f.description)} | ${f.status} |`);
      }
      emitAnonAfter(f.code);
    }
  } else {
    // Simple: one row per feature
    lines.push('| # | Feature | Description | Status |');
    lines.push('|---|---------|-------------|--------|');
    // COMP-MCP-MIGRATION-2-1: no truncation. Curated descriptions are
     // often multi-sentence; truncating them at 80 chars makes regen lossy.
     // Markdown tables tolerate long cells fine.
    emitAnonAfter(null); // any head-of-table anon rows
    for (const f of features) {
      const num = f.position ?? '—';
      const desc = escCell(f.description ?? '');
      lines.push(`| ${num} | ${f.code} | ${desc} | ${f.status} |`);
      emitAnonAfter(f.code);
    }
  }

  // Any anon rows whose predecessor was deleted: append at the end of the table.
  for (const [, leftover] of anonByPredecessor) {
    for (const raw of leftover) lines.push(raw);
  }

  // Exit criteria
  const exit = features[0]?.phaseExit;
  if (exit) {
    lines.push('', `**Exit:** ${exit}`);
  }

  // Links to design docs
  const docsLinks = features
    .filter(f => f.designDoc)
    .map(f => `See \`${f.designDoc}\` for ${f.code} design.`);
  if (docsLinks.length > 0) {
    lines.push('', docsLinks.join('\n'));
  }

  return lines.join('\n');
}

/**
 * Build a Key Documents section from features that have design docs.
 */
function buildKeyDocs(features, featuresDir) {
  const docs = features
    .filter(f => existsSync || f.designDoc) // always include if designDoc is set
    .filter(f => f.designDoc)
    .map(f => `| \`${f.designDoc}\` | ${f.code} design |`);

  if (docs.length === 0) return null;

  return [
    '## Key Documents',
    '',
    '| Document | What it is |',
    '|---|---|',
    ...docs,
  ].join('\n');
}

/**
 * Refuse a write that ends in a new ROADMAP.md while a feature record cannot be read: the render leaves that record out,
 * so its row would be lost. Every status writer calls this before its first write. A record that was read but is no
 * roadmap record (no status, another code) only counts when the roadmap has a row for it. Readers keep their warning.
 */
export function assertRecordsReadable(cwd, kept = 'Nothing was changed') {
  if (isNarrativeOwned(cwd) || preserveRoadmap(cwd)) return;
  const featuresDir = loadFeaturesDir(cwd);
  const faults = [];
  listFeatures(cwd, featuresDir, (fault) => faults.push(fault));
  if (!faults.length) return;
  let rows = new Set();
  const roadmapPath = resolveRoadmapPath(cwd);
  if (faults.some((fault) => !fault.unread) && existsSync(roadmapPath)) {
    rows = new Set(parseRoadmap(readDocument(roadmapPath)).map((row) => row.code));
  }
  const lost = faults.filter(({ code, named, unread }) => unread || rows.has(code) || rows.has(named));
  if (!lost.length) return;
  const names = lost.map(({ code, detail }) => `${join(featuresDir, code, 'feature.json')} (${detail})`).join(', ');
  throw Object.assign(
    new Error(`the roadmap would lose the row of a feature whose record cannot be used: ${names}. Repair or move the file, then retry. ${kept}`),
    { code: 'ROADMAP_RECORD_UNREADABLE', codes: lost.map((fault) => fault.code) },
  );
}

/** The text of a row comes from the record. Name the words it replaces: the file may have been changed by hand. */
function warnRowText(base, features) {
  const texts = new Map(features.filter((f) => !f.items?.length).map((f) => [f.code, String(f.description ?? '').replace(/\*\*/g, '').trim()]));
  for (const { code, description } of parseRoadmap(base)) {
    if (texts.has(code) && texts.get(code) !== description) console.warn(`ROADMAP.md: the row of ${code} now has the text of its record. It was "${description}".`);
  }
}

/**
 * Write the generated ROADMAP.md to disk.
 *
 * @param {string} cwd - Project root
 * @param {object} [opts]
 */
export function writeRoadmap(cwd, opts = {}) {
  const roadmapPath = resolveRoadmapPath(cwd);

  // A narrative-owned file is never regenerated. A project that explicitly
  // takes status from the record can mirror a single status transition.
  const narrative = isNarrativeOwned(cwd);
  if (narrative && (!opts.transition || statusSource(cwd) !== 'record')) {
    console.warn(narrativeOwnedMessage(cwd));
    return roadmapPath;
  }

  if (preserveRoadmap(cwd)) {
    console.warn('Preserving combined or enrolled roadmap. Read current records in Compose.');
    return roadmapPath;
  }

  assertRecordsReadable(cwd, 'ROADMAP.md was left as it is');
  const base = existsSync(roadmapPath) ? readDocument(roadmapPath) : '';
  // Treat edited rows like hand-authored material for this run. The generator
  // preserves them verbatim and cannot recreate an intentionally removed row.
  const transition = changesHold(opts.transition) ? opts.transition : undefined;
  const sweep = protectSweep(cwd, base, transition);
  const featuresDir = opts.featuresDir ?? loadFeaturesDir(cwd);
  const records = listRoadmapFeatures(cwd, featuresDir);
  const features = sweep?.held.size ? records.filter(f => !sweep.held.has(f.code)) : records;
  const change = opts.transition;
  const target = change && features.find(f => f.code === change.code && f.status === change.to);
  const written = target && !target.items?.length ? writtenEntries(base) : null;
  const inPlace = written?.has(target.code) && (narrative || hasWrittenPlace(target, written));
  let content;
  if (inPlace) {
    content = changeWrittenEntry(base, written, change);
    if (content === base) return roadmapPath;
  } else {
    if (change && sweep?.held.has(change.code)) {
      const message = `ROADMAP.md: the manual edit for ${change.code} remains in place. Review it before the next start.`;
      if (change.reportConflict) throw Error(message);
      console.warn(message);
    }
    if (narrative) return roadmapPath;
    // Generated mirrors and groups still use the full lossless renderer.
    let source = base;
    if (transition && target) {
      source = syncSectionStatus(base, new Map([[transition.code, transition.to]]), {
        trailingStatusOnly: true,
        onSkipped: sec => console.warn(`ROADMAP.md: review the status in the section for ${sec.code} at line ${sec.line}. It was not updated.`),
      });
    }
    const heldFeatures = sweep?.held.size
      ? records.filter(f => sweep.held.has(f.code)).map(f => ({ phase: f.phase, status: 'PARTIAL' })) : [];
    content = generateRoadmapFromBase(source, features, { ...opts, cwd, featuresDir, heldFeatures, now: opts.now ?? localDay() });
    assertTextKept(source, content, features);
    warnRowText(base, features);
  }
  replaceRoadmap(roadmapPath, content, sweep || inPlace ? () => {
    if (readDocument(roadmapPath) !== base) throw Error(sweep
      ? 'The roadmap changed during Build all. Review the saved edit.'
      : 'The roadmap changed during the edit. Review the saved text.');
  } : undefined);
  sweep?.remember(content);
  return roadmapPath;
}
