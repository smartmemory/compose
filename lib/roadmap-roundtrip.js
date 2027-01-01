/**
 * roadmap-roundtrip.js — prove ROADMAP.md is a deterministic fixed point of
 * feature.json. Pure: no filesystem, no event/stderr side effects.
 *
 * COMP-ROADMAP-RT.
 */

import { hasWrittenPlace, writtenEntries } from './roadmap-written.js';
import { generateRoadmapFromBase } from './roadmap-gen.js';
import { parseRoadmap } from './roadmap-parser.js';
import { isFeatureCode } from './feature-code.js';
import { fenceReader } from './roadmap-fence.js';
import { textFault } from './roadmap-residue.js';

export const MAX_REGEN_PASSES = 3;

/**
 * Human-readable labels for the lossless (LOSSLESS_*) diff kinds. Shared by the
 * CLI (`roadmap check`) and the project validator (ROADMAP_LOSSY findings) so the
 * two surfaces can't drift in their wording.
 */
export const LOSSY_LABELS = {
  LOSSLESS_MISSING: 'roadmap missing a row for feature.json entry',
  LOSSLESS_EXTRA: 'roadmap row not backed by feature.json',
  LOSSLESS_CHANGED: 'roadmap row disagrees with feature.json',
  LOSSLESS_TEXT: 'the next write is refused, it would lose text',
  LOSSLESS_CUT: 'a heading stands without its text, what followed it may be lost',
};

/** Human-readable one-line description of a lossless diff. */
export function describeLossyDiff(d) {
  const label = LOSSY_LABELS[d.kind] ?? d.kind;
  const code = d.code ? ` ${d.code}` : '';
  const detail = d.detail ? `: ${d.detail}` : '';
  return `${label}${code}${detail}`;
}

/**
 * @typedef {{ kind: string, phaseId?: string, code?: string, detail?: string }} Diff
 * @typedef {{ fixedPoint: boolean, lossless: boolean, canonical: string, passes: number, diffs: Diff[] }} RoundtripResult
 */

/**
 * @param {string} baseText  Existing ROADMAP.md content ('' for a fresh file)
 * @param {Array}  features  feature.json feature objects
 * @param {object} [opts]    { now, maxPasses, projectName, projectDescription, externalPrefixes }
 * @param {string[]} [opts.externalPrefixes]  Code prefixes (e.g. ['STRAT-']) for
 *   features owned by OTHER projects, present in this roadmap only as
 *   cross-project references. A parsed code matching any prefix is NOT flagged
 *   LOSSLESS_EXTRA. Defaults to [].
 * @returns {RoundtripResult}
 */
export function checkRoundtrip(baseText, features, opts = {}) {
  const maxPasses = opts.maxPasses ?? MAX_REGEN_PASSES;
  const externalPrefixes = opts.externalPrefixes ?? [];
  const isExternal = (code) => externalPrefixes.some(p => code.startsWith(p));
  // Pure: never pass cwd (so no drift I/O); suppressDrift belt-and-suspenders.
  const genOpts = { ...opts, cwd: undefined, suppressDrift: true };
  const diffs = [];

  // --- Fixed point: iterate gen until output stabilizes. ---
  // Each pass regenerates from the previous output; convergence = next === canonical.
  // On non-convergence within maxPasses, emit exactly one FIXED_POINT_DIVERGENCE
  // diff comparing the last two distinct passes. canonical is always the last pass.
  let canonical = generateRoadmapFromBase(baseText, features, genOpts);
  let passes = 1;
  let fixedPoint = false;
  while (passes < maxPasses) {
    const next = generateRoadmapFromBase(canonical, features, genOpts);
    passes++;
    if (next === canonical) { fixedPoint = true; break; }
    const prev = canonical;
    canonical = next;
    if (passes === maxPasses) {
      diffs.push({ kind: 'FIXED_POINT_DIVERGENCE', detail: firstDiffLine(prev, canonical) });
    }
  }

  // --- Losslessness: parse canonical, aggregate by code, exclude anon. ---
  const parsed = parseRoadmap(canonical);
  const byCode = new Map();
  for (const e of parsed) {
    if (e.code.startsWith('_anon_') || !isFeatureCode(e.code)) continue;
    const arr = byCode.get(e.code) ?? [];
    arr.push(e);
    byCode.set(e.code, arr);
  }

  const written = writtenEntries(canonical);
  const featureCodes = new Set();
  for (const f of features) {
    featureCodes.add(f.code);
    const group = hasWrittenPlace(f, written) ? written.get(f.code) : byCode.get(f.code);
    if (!group || group.length === 0) {
      diffs.push({ kind: 'LOSSLESS_MISSING', code: f.code, phaseId: f.phase });
      continue;
    }
    const hasItems = Array.isArray(f.items) && f.items.length > 0;
    if (hasItems) {
      const want = f.items.map(i => up(i.status ?? f.status));
      const got = group.map(e => up(e.status));
      if (want.length !== got.length || want.some((s, i) => s !== got[i])) {
        diffs.push({ kind: 'LOSSLESS_CHANGED', code: f.code, phaseId: f.phase,
          detail: `items: want [${want}] got [${got}]` });
      }
    } else {
      const e = group[0];
      if (up(e.status) !== up(f.status)) {
        diffs.push({ kind: 'LOSSLESS_CHANGED', code: f.code, phaseId: f.phase,
          detail: `status: want ${up(f.status)} got ${up(e.status)}` });
      }
      // feature.json stores a FLAT phase, but the parser yields a full
      // milestone path ("Phase > Milestone") for ### sub-headings. Compare on
      // the top-level phase only; surface the full parsed phaseId in detail so
      // genuine drift stays legible.
      const topPhase = e.phaseId ? e.phaseId.split(' > ')[0].trim() : e.phaseId;
      if (f.phase && topPhase && topPhase !== f.phase) {
        diffs.push({ kind: 'LOSSLESS_CHANGED', code: f.code, phaseId: f.phase,
          detail: `phase: want ${f.phase} got ${e.phaseId}` });
      }
    }
  }
  for (const code of byCode.keys()) {
    if (!featureCodes.has(code) && !isExternal(code)) diffs.push({ kind: 'LOSSLESS_EXTRA', code });
  }

  // --- The text a person wrote: what the next write would lose, and the mark an earlier loss left behind. ---
  const fault = textFault(baseText ?? '', canonical, features);
  if (fault) diffs.push({ kind: 'LOSSLESS_TEXT', detail: fault.why, fault });
  const inFence = fenceReader();
  (baseText ?? '').split('\n').forEach((line, i) => {
    if (!inFence(line) && /^#{1,6}\s*$/.test(line)) diffs.push({ kind: 'LOSSLESS_CUT', detail: `line ${i + 1}` });
  });

  const lossless = !diffs.some(d => d.kind.startsWith('LOSSLESS_'));
  return { fixedPoint, lossless, canonical, passes, diffs };
}

function up(s) { return String(s ?? '').toUpperCase().trim(); }

/** First differing line between two texts, for FIXED_POINT_DIVERGENCE.detail. */
function firstDiffLine(a, b) {
  const al = a.split('\n'), bl = b.split('\n');
  const n = Math.max(al.length, bl.length);
  for (let i = 0; i < n; i++) {
    // The ?? '' padding means any length difference surfaces as a line mismatch,
    // so the loop always returns when a !== b (the only caller's precondition).
    if (al[i] !== bl[i]) return `line ${i + 1}: "${al[i] ?? ''}" → "${bl[i] ?? ''}"`;
  }
  return '';
}
