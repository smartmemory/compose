/**
 * Preservation helpers for typed-writer regen of ROADMAP.md.
 *
 * COMP-MCP-MIGRATION-2-1-1 (Option A — hand-rolled augmentation).
 *
 * Three pure functions with no I/O. Each scans an existing ROADMAP.md
 * source string and returns a Map of curated content for the writer to
 * splice back during regen, so typed-writer flips don't destroy:
 *
 *   - phase-status overrides like `PARKED (Claude Code dependency)`
 *   - anonymous historical rows with `—` in the Feature column
 *   - non-feature sections wrapped in `<!-- preserved-section: <id> -->`
 */

import { FEATURE_CODE_RE_STRICT } from './feature-code.js';
import { splitPhaseHeading, PHASE_HEADING_TEXT_RE } from './roadmap-heading.js';
import { fenceReader } from './roadmap-fence.js';
import { RoadmapUnbalancedMarkerError, RoadmapDuplicateMarkerError } from './roadmap-errors.js';

const TABLE_HEADER_RE = /^\|.*\|$/;
const TABLE_DIVIDER_RE = /^\|[\s|:-]+\|$/;
const TABLE_ROW_RE = /^\|.+\|$/;

// Exported so roadmap-parser.js can apply the SAME preserved-section skipping
// (single source of truth — parser and preservers must agree on what's preserved).
export const PRESERVED_OPEN_RE = /^<!--\s*preserved-section:\s*([a-z][a-z0-9-]*)\s*-->\s*$/;
export const PRESERVED_CLOSE_RE = /^<!--\s*\/preserved-section\s*-->\s*$/;

/**
 * Scan ROADMAP.md text and return a Map of phaseId → override text.
 *
 * Override is the substring after `— ` in any `## ...` heading line.
 * Headings without an em-dash override are not included.
 * Headings inside fenced code blocks are ignored.
 *
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function readPhaseOverrides(text) {
  const out = new Map();
  const inFence = fenceReader();
  let inPreserved = false;
  for (const line of text.split('\n')) {
    if (inFence(line)) continue;
    // Headings inside a preserved-section are part of curated content emitted
    // verbatim by readPreservedSections — they are not phase overrides.
    if (PRESERVED_OPEN_RE.test(line)) { inPreserved = true; continue; }
    if (PRESERVED_CLOSE_RE.test(line)) { inPreserved = false; continue; }
    if (inPreserved) continue;
    const m = line.match(PHASE_HEADING_TEXT_RE);
    if (m) {
      // Only a recognized trailing status token counts as an override; an
      // em-dash that is part of the title (no status token after it) yields no
      // override. See splitPhaseHeading / issue #38.
      const { title, status } = splitPhaseHeading(m[1]);
      if (status) out.set(title, status);
    }
  }
  return out;
}

/**
 * Scan ROADMAP.md text and return a Map of phaseId → AnonRow[].
 *
 * AnonRow shape: { rawLine, predecessorCode }
 * - rawLine: the full table-row line as it appears in source.
 * - predecessorCode: feature code of the prior typed row in the same phase
 *   table, or null if this anon row was at the table head (no typed predecessor).
 *
 * A row is "anonymous" if its Feature column (detected by header) is `—` or
 * doesn't match FEATURE_CODE_RE_STRICT. The current parser regex (looser, requires
 * trailing -<digits>) is NOT used here; we use the strict regex for accurate
 * classification (anon means truly no feature code, not the parser's regex bug).
 * For the 3-col anonymous form (`# | Item | Status`), all rows are anon.
 *
 * @param {string} text
 * @returns {Map<string, Array<{rawLine: string, predecessorCode: string|null}>>}
 */
export function readAnonymousRows(text) {
  const out = new Map();
  const inFence = fenceReader();
  let inPreserved = false;
  let currentPhaseId = null;
  let inTable = false;
  let codeColIdx = -1; // -1 means anonymous-form (3-col) table
  let lastTypedCode = null;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence(line)) continue;

    // Rows inside a preserved-section are owned verbatim by
    // readPreservedSections — never capture them as anon (else generate emits
    // them twice and the roundtrip accumulates duplicates every pass). Keep
    // currentPhaseId across the block (the phase is unchanged by it); only the
    // table state resets, so anon rows AFTER the block still anchor correctly.
    if (PRESERVED_OPEN_RE.test(line)) {
      inPreserved = true;
      inTable = false; codeColIdx = -1; lastTypedCode = null;
      continue;
    }
    if (PRESERVED_CLOSE_RE.test(line)) { inPreserved = false; continue; }
    if (inPreserved) continue;

    // Phase heading resets table state.
    const phaseMatch = line.match(PHASE_HEADING_TEXT_RE);
    if (phaseMatch && line.startsWith('## ')) {
      currentPhaseId = splitPhaseHeading(phaseMatch[1]).title;
      inTable = false;
      codeColIdx = -1;
      lastTypedCode = null;
      continue;
    }

    if (!currentPhaseId) continue;
    if (!TABLE_ROW_RE.test(line.trim())) {
      inTable = false;
      codeColIdx = -1;
      lastTypedCode = null;
      continue;
    }

    // Split on UNESCAPED pipes only (lockstep with roadmap-parser.js), then
    // unescape `\|` → `|`. This affects column detection / code extraction only;
    // anon rows are stored as `rawLine: line` verbatim below, so the raw source
    // line round-trips unchanged regardless of escaping.
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map(c => c.trim().replace(/\\\|/g, '|'));

    // Header row — detect column layout.
    if (!inTable) {
      const lower = cells.map(c => c.toLowerCase());
      const featureIdx = lower.findIndex(c => c === 'feature');
      if (featureIdx !== -1) {
        codeColIdx = featureIdx;
      } else if (lower[0] === 'id') {
        codeColIdx = 0;
      } else {
        codeColIdx = -1; // anonymous form
      }
      inTable = true;
      lastTypedCode = null;
      continue;
    }

    // Skip divider rows.
    if (TABLE_DIVIDER_RE.test(line.trim())) continue;

    // Data row. A code that matches the strict contract case-INSENSITIVELY is
    // a typed row (the same feature as feature.json's uppercase code); anchor by
    // the uppercased canonical form so emitAnonAfter() re-places following anon
    // rows during regen. Classifying a lowercase code as anon would preserve a
    // phantom duplicate alongside the regenerated typed row (GENFIX T5).
    let isAnon = false;
    let typedCode = null;
    if (codeColIdx === -1) {
      isAnon = true;
    } else {
      const codeCell = cells[codeColIdx] ?? '';
      const upper = codeCell.toUpperCase();
      if (codeCell === '—' || codeCell === '' || !FEATURE_CODE_RE_STRICT.test(upper)) {
        isAnon = true;
      } else {
        typedCode = upper;
      }
    }

    if (isAnon) {
      const arr = out.get(currentPhaseId) ?? [];
      arr.push({ rawLine: line, predecessorCode: lastTypedCode });
      out.set(currentPhaseId, arr);
    } else {
      lastTypedCode = typedCode;
    }
  }
  return out;
}

/**
 * Scan ROADMAP.md text and return a Map of preserved-section id → rawSource.
 *
 * rawSource includes both open and close markers and everything between.
 * Markers inside fenced code blocks are ignored.
 *
 * Unbalanced markers (open without matching close): with `strict: false`
 * (default) they are excluded, matching every existing reader/parser call site.
 * With `strict: true` — used by the CLI write path (COMP-CONFLICT-MERGE) — they
 * raise `RoadmapUnbalancedMarkerError` instead of being silently dropped, because
 * a typo'd close otherwise deletes exactly the content it was meant to protect.
 *
 * @param {string} text
 * @param {object} [opts]
 * @param {boolean} [opts.strict=false] raise on any unbalanced open marker
 * @returns {Map<string, string>}
 */
export function readPreservedSections(text, { strict = false } = {}) {
  const out = new Map();
  const inFence = fenceReader();
  let openId = null;
  let openLineIdx = -1;
  const unbalanced = [];
  const duplicates = [];
  const lines = text.split('\n');

  // Track byte offsets to slice rawSource.
  // Compute cumulative offsets per line (start-of-line offsets).
  const lineOffsets = new Array(lines.length + 1);
  lineOffsets[0] = 0;
  for (let i = 0; i < lines.length; i++) {
    lineOffsets[i + 1] = lineOffsets[i] + lines[i].length + 1; // +1 for newline
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence(line)) continue;

    const openMatch = line.match(PRESERVED_OPEN_RE);
    if (openMatch) {
      // A new open before the previous one closed leaves the previous unbalanced.
      if (openId !== null) unbalanced.push({ id: openId, lineNo: openLineIdx + 1 });
      openId = openMatch[1];
      openLineIdx = i;
      continue;
    }
    if (openId !== null && PRESERVED_CLOSE_RE.test(line)) {
      // A second balanced section with the same id overwrites the first in the
      // Map — silently dropping it on regen. Record the duplicate occurrence.
      if (out.has(openId)) duplicates.push({ id: openId, lineNo: openLineIdx + 1 });
      const startOffset = lineOffsets[openLineIdx];
      const endOffset = lineOffsets[i + 1] - 1; // exclude trailing newline of close marker line
      out.set(openId, text.slice(startOffset, endOffset));
      openId = null;
      openLineIdx = -1;
    }
  }
  if (openId !== null) unbalanced.push({ id: openId, lineNo: openLineIdx + 1 });
  // Default: silently drop unbalanced opens / collapse duplicate ids (existing
  // readers/parsers rely on this). Strict (CLI write path): raise, since either
  // loses data.
  if (strict && unbalanced.length > 0) throw new RoadmapUnbalancedMarkerError(unbalanced);
  if (strict && duplicates.length > 0) throw new RoadmapDuplicateMarkerError(duplicates);
  return out;
}

/**
 * For each `## ` phase heading in source, capture the entire phase block —
 * heading line + everything up to (but not including) the next `## ` heading,
 * `<!-- preserved-section: ... -->` open marker, or EOF. Trailing `---`
 * separator and surrounding blank lines before the next boundary are excluded.
 *
 * Used by the writer as a fallback for phases that have no feature.json
 * features — emit the raw block verbatim so curated prose, exit text, and
 * legacy table formatting all survive regen.
 *
 * Headings inside fenced code blocks are ignored.
 *
 * @param {string} text
 * @returns {Map<string, string>}
 */
export function readPhaseBlocks(text) {
  const out = new Map();
  const inFence = fenceReader();
  let inPreserved = false;
  let currentPhaseId = null;
  let currentStartLineIdx = -1;
  const lines = text.split('\n');

  const finalize = (endLineIdx) => {
    if (currentPhaseId === null || currentStartLineIdx < 0) return;
    // Walk back over trailing blank lines and a single `---` separator.
    let endIdx = endLineIdx;
    while (endIdx > currentStartLineIdx && lines[endIdx - 1].trim() === '') endIdx--;
    if (endIdx > currentStartLineIdx && lines[endIdx - 1].trim() === '---') endIdx--;
    while (endIdx > currentStartLineIdx && lines[endIdx - 1].trim() === '') endIdx--;
    const block = lines.slice(currentStartLineIdx, endIdx).join('\n');
    out.set(currentPhaseId, block);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inFence(line)) continue;

    if (PRESERVED_OPEN_RE.test(line)) {
      finalize(i);
      currentPhaseId = null;
      currentStartLineIdx = -1;
      inPreserved = true;
      continue;
    }
    if (PRESERVED_CLOSE_RE.test(line)) {
      inPreserved = false;
      continue;
    }
    if (inPreserved) continue;

    const phaseMatch = line.match(PHASE_HEADING_TEXT_RE);
    if (phaseMatch && line.startsWith('## ')) {
      finalize(i);
      currentPhaseId = splitPhaseHeading(phaseMatch[1]).title;
      currentStartLineIdx = i;
    }
  }
  finalize(lines.length);

  return out;
}

/**
 * Return the array of phaseIds in their order of appearance in source.
 *
 * Used by the writer to preserve original phase order when emitting phases
 * that exist only in the source (no feature.json features). Headings inside
 * fenced code blocks or inside open preserved-section markers are ignored.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function readPhaseOrder(text) {
  const out = [];
  const inFence = fenceReader();
  let inPreserved = false;
  for (const line of text.split('\n')) {
    if (inFence(line)) continue;

    if (PRESERVED_OPEN_RE.test(line)) {
      inPreserved = true;
      continue;
    }
    if (PRESERVED_CLOSE_RE.test(line)) {
      inPreserved = false;
      continue;
    }
    if (inPreserved) continue;

    const phaseMatch = line.match(PHASE_HEADING_TEXT_RE);
    if (phaseMatch && line.startsWith('## ')) {
      out.push(splitPhaseHeading(phaseMatch[1]).title);
    }
  }
  return out;
}

/**
 * For each preserved section, find the phaseId of the most recent `## ` heading
 * before its open marker. Returns Map<id, phaseId|null>.
 *
 * Used by the writer to splice preserved sections back into the regenerated
 * output at the correct sequential position relative to phases.
 *
 * - `null` anchor means the preserved section appeared at the top of the
 *   file before any phase heading (e.g. Roadmap Conventions).
 * - Markers inside fenced code blocks are ignored (false-positive guard).
 * - Open markers without a matching close are excluded.
 *
 * @param {string} text
 * @returns {Map<string, string|null>}
 */
export function readPreservedSectionAnchors(text) {
  const out = new Map();
  const inFence = fenceReader();
  let currentPhaseId = null;
  let openId = null;
  let openAnchor = null;

  for (const line of text.split('\n')) {
    if (inFence(line)) continue;

    // Phase headings inside an open preserved-section do NOT advance the anchor.
    if (openId === null) {
      const phaseMatch = line.match(PHASE_HEADING_TEXT_RE);
      if (phaseMatch && line.startsWith('## ') && !PRESERVED_OPEN_RE.test(line) && !PRESERVED_CLOSE_RE.test(line)) {
        currentPhaseId = splitPhaseHeading(phaseMatch[1]).title;
        continue;
      }
    }

    const openMatch = line.match(PRESERVED_OPEN_RE);
    if (openMatch) {
      openId = openMatch[1];
      openAnchor = currentPhaseId;
      continue;
    }
    if (openId !== null && PRESERVED_CLOSE_RE.test(line)) {
      out.set(openId, openAnchor);
      openId = null;
      openAnchor = null;
    }
  }
  return out;
}

/**
 * The text cut at its phase headings and nowhere else, so nothing between two headings can be missed.
 * `open` says for each line whether it is text of the roadmap: false inside code blocks and preserved sections.
 *
 * @param {string} text
 * @returns {{lines: string[], open: boolean[], phases: {title: string, start: number, end: number, kept: {start: number, end: number}[]}[], first: number}}
 *   kept: the preserved sections of the phase; first: the first phase heading; every end is exclusive
 */
export function cutPhases(text) {
  const lines = text.split('\n');
  const open = [], phases = [];
  const inFence = fenceReader();
  let inPreserved = false;
  lines.forEach((line, i) => {
    const fenced = inFence(line);
    if (!fenced && !inPreserved && PRESERVED_OPEN_RE.test(line)) {
      inPreserved = true;
      phases.at(-1)?.kept.push({ start: i, end: lines.length });
    }
    open.push(!fenced && !inPreserved);
    if (!fenced && PRESERVED_CLOSE_RE.test(line)) {
      if (inPreserved && phases.at(-1)?.kept.length) phases.at(-1).kept.at(-1).end = i + 1;
      inPreserved = false;
      return;
    }
    const heading = open[i] && line.startsWith('## ') && line.match(PHASE_HEADING_TEXT_RE);
    if (!heading) return;
    if (phases.length) phases.at(-1).end = i;
    phases.push({ title: splitPhaseHeading(heading[1]).title, start: i, end: lines.length, kept: [] });
  });
  return { lines, open, phases, first: phases[0]?.start ?? lines.length };
}
