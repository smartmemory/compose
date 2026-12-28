/**
 * roadmap-sections.js — section-mode ROADMAP.md parse (COMP-ROADMAP-BLOCKS-1).
 *
 * Narrative roadmaps (SmartMemory) keep one entry per section:
 *
 *   ## ID                      or   ### ID — title
 *   **Status:** PLANNED. **Initiative:** X. **Lane:** Y
 *
 * parseRoadmap() counts only table rows, so these read as zero. This parser
 * returns the same record shape (code, description, status, phaseId, position)
 * plus initiative, lane, blocks and the source line. Nothing is guessed: an
 * entry with no status line, an unknown status, a duplicate id, or a heading
 * that is not an id goes to `rejects` with its line and reason.
 * No model call; pure text parse.
 */
import { isFeatureCode } from './feature-code.js';
import { STATUS_TOKENS } from './roadmap-heading.js';

// Tokens seen in the wild that are not in the Compose enum.
export const STATUS_ALIASES = { OPEN: 'PLANNED', SPLIT: 'SUPERSEDED' };
export const KNOWN_SECTION_STATUSES = new Set([...STATUS_TOKENS, ...Object.keys(STATUS_ALIASES)]);

const HEADING_RE = /^(#{2,3})\s+(.+?)\s*$/;
const FENCE_RE = /^\s*```/;
const STATUS_LINE_RE = /^\*\*Status:\*\*\s*(.*)$/;
// Relaxed mode (COMP-ROADMAP-RECORDS-LOADER-1): `**Status (initiative):**` lines count too.
const STATUS_LINE_RELAXED_RE = /^\*\*Status(?: \([^)]*\))?:\*\*\s*(.*)$/;
/** Relaxed id rule: a strict feature code, or one with dots in a part (`CORE-2.0-X-1`); never a lowercase suffix. */
export const ROADMAP_ID_RE = /^[A-Z][A-Z0-9.]*(?:-[A-Z0-9][A-Z0-9.]*)+$/;
export const isRoadmapId = (code) => typeof code === 'string' && ROADMAP_ID_RE.test(code) && !code.endsWith('.');
const NEXT_FIELD = String.raw`(?=\s+\*\*[A-Za-z][^*\n]{0,40}:\*\*|$)`;

/** Read `**Name:** value` (inline or own line); value ends at the next `**Field:**`. */
export function readField(text, name) {
  const m = text.match(new RegExp(String.raw`\*\*${name}:\*\*\s*(.*?)` + NEXT_FIELD, 'm'));
  return m ? m[1].replace(/\s+/g, ' ').trim().replace(/[.;]$/, '') : '';
}

/** Split heading text into { code, title } or null when it does not start with an id. */
export function splitIdHeading(text, { relaxed = false, allowSuffix = false } = {}) {
  // Relaxed: when the strict shape does not fit, the first whitespace-separated token is the id (`EXAMPLE-UX-13 V2+ — ...`).
  const m = text.match(/^(\S+?)(?:\s*(?:—|–|:|\s-)\s*(.*))?$/) ?? (relaxed ? text.match(/^(\S+)\s+(.*)$/) : null);
  if (!m) return null;
  let code = m[1].replace(/^`|`$/g, '').replace(/\*\*/g, '');
  if (relaxed) code = code.replace(/~~/g, '').replace(/`/g, '').replace(/:$/, '');
  const suffix = allowSuffix && code.match(/^(.+\d)(?:[a-z]+|(?:-[a-z][a-z0-9]*)+)$/);
  const suffixed = suffix && isRoadmapId(suffix[1]);
  if (!(relaxed ? isRoadmapId(code) || suffixed : isFeatureCode(code))) return null;
  return { code, title: (m[2] ?? '').trim() };
}

function statusFrom(raw, relaxed = false) {
  let clean = raw.replace(/\*\*/g, '').replace(/`/g, '').trim();
  if (relaxed) clean = raw.replace(/~~.*?~~/g, '').replace(/\*\*/g, '').replace(/`/g, '').replace(/^[\s→-]+/, '');
  const m = clean.match(/^([A-Za-z_]+)/);
  return m ? m[1].toUpperCase() : '';
}

/**
 * @param {string} text ROADMAP.md content
 * @param {{warn?: (msg: string) => void, relaxed?: boolean}} [opts] relaxed (COMP-ROADMAP-RECORDS-LOADER-1, used by the
 *   records loader): `**Status (initiative):**` lines, struck words skipped in a status line, a backticked status word on
 *   the heading itself when there is no status line, and dotted ids (`CORE-2.0-X-1`). Off = the original rules.
 * @returns {{entries: object[], rejects: {line:number, heading:string, reason:string, detail?:string}[], warnings: string[], groups: string[]}}
 */
export function parseRoadmapSections(text, opts = {}) {
  const warn = opts.warn ?? ((m) => console.warn(m));
  const relaxed = opts.relaxed === true;
  const statusRe = relaxed ? STATUS_LINE_RELAXED_RE : STATUS_LINE_RE;
  const lines = text.split(/\r?\n/);
  const heads = []; // { idx, level, text }
  let inFence = false;
  lines.forEach((line, idx) => {
    if (FENCE_RE.test(line)) { inFence = !inFence; return; }
    if (inFence) return;
    const m = line.match(HEADING_RE);
    if (m) heads.push({ idx, level: m[1].length, text: m[2] });
  });
  // A single-# title also ends a section.
  const entries = [], rejects = [], warnings = [], groups = [];
  const seen = new Map();
  const aliasSeen = new Set();
  let phaseId = '';

  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].idx : lines.length;
    const body = [];
    let fence = false;
    for (let k = h.idx + 1; k < end; k++) {
      if (FENCE_RE.test(lines[k])) { fence = !fence; continue; }
      if (!fence) body.push(lines[k]);
    }
    let statusLine = body.find((l) => statusRe.test(l));
    const id = splitIdHeading(h.text, { relaxed, allowSuffix: opts.allowSuffix });
    let raw = statusLine ? statusLine.match(statusRe)[1] : null;
    if (!statusLine && relaxed && id) {
      const inline = [...h.text.matchAll(/`([A-Za-z_]+)`/g)].map((x) => x[1].toUpperCase()).filter((w) => KNOWN_SECTION_STATUSES.has(w));
      if (inline.length) { raw = inline[inline.length - 1]; statusLine = `**Status:** ${raw}`; }
    }
    if (!statusLine) {
      if (id) rejects.push({ line: h.idx + 1, heading: h.text, reason: 'no-status-line' });
      else if (h.level === 2) { phaseId = h.text; groups.push(h.text); }
      return;
    }
    if (!id) {
      rejects.push({ line: h.idx + 1, heading: h.text, reason: 'heading-not-id' });
      return;
    }
    let status = statusFrom(raw, relaxed);
    if (!KNOWN_SECTION_STATUSES.has(status)) {
      rejects.push({ line: h.idx + 1, heading: h.text, reason: 'unknown-status', detail: raw.slice(0, 40) });
      return;
    }
    if (seen.has(id.code)) {
      rejects.push({ line: h.idx + 1, heading: h.text, reason: 'duplicate-id', detail: `first at line ${seen.get(id.code)}` });
      return;
    }
    if (STATUS_ALIASES[status]) {
      if (!aliasSeen.has(status)) {
        aliasSeen.add(status);
        const msg = `roadmap sections: status ${status} mapped to ${STATUS_ALIASES[status]} (first at line ${h.idx + 1})`;
        warnings.push(msg); warn(`WARNING ${msg}`);
      }
      status = STATUS_ALIASES[status];
    }
    seen.set(id.code, h.idx + 1);
    const block = [statusLine, ...body].join('\n');
    entries.push({
      code: id.code,
      description: id.title,
      status,
      phaseId,
      position: entries.length,
      initiative: readField(block, 'Initiative'),
      lane: readField(block, 'Lane'),
      blocks: readField(block, 'Blocks'),
      line: h.idx + 1,
    });
  });
  return { entries, rejects, warnings, groups };
}

/** Shape key of a heading that did not fit: first-token class + separator + title marker. */
export function headingShape(text) {
  const m = text.match(/^(\S+?):?(?:\s+(—|–|-|:)\s*|\s+|$)(.*)$/) ?? [null, text, '', ''];
  const tok = m[1].replace(/`/g, '');
  let cls;
  if (isFeatureCode(tok)) cls = 'ID';
  else if (/^[A-Z][A-Z0-9-]*[0-9][a-z]+$/.test(tok)) cls = 'ID+lowercase-suffix';
  else cls = 'word';
  const sep = m[2] || 'space';
  return `${cls} ${sep} ${m[3] ? 'title' : '(none)'}${/\([^)]*\)\s*$/.test(text) ? ' (trailing parenthetical)' : ''}`;
}
