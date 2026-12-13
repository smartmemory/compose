/**
 * roadmap-narrative-convert.js — deterministic, idempotent converter of a narrative ROADMAP.md into feature records
 * (SM-ROADMAP-RECORDS-1, converter mode; owner via s1-chat: "convert smartmemory roadmap to compose format at lowest cost").
 *
 * No model call. Reads the roadmap with lib/roadmap-narrative-read.js and sorts every entry into:
 *   - closed: COMPLETE, SUPERSEDED, KILLED, or PARKED with no `plan.md` in its folder (left alone);
 *   - clean: open with a status word and one unambiguous code (the script converts it);
 *   - leftover: what a model must read (no status word, an unknown status word, a code on the roadmap twice, an id
 *     heading that only groups list entries), each with its reason.
 * Write mode is additive only and open entries only: `<features>/<CODE>/feature.json` (status, title, priority,
 * depends/blocks, lane and the rest under `roadmap`, legacyOrdinal when the entry has one, `source` = the
 * ROADMAP.md line range) and, for an entry with no folder, `notes.md` holding its roadmap text verbatim. An existing
 * feature.json or notes.md is never overwritten (reported as skipped). ROADMAP.md is only read, never written.
 * A rerun writes nothing new: every file it would write already exists.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeFeature } from './feature-json.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';

export const CLOSED_STATUSES = new Set(['COMPLETE', 'SUPERSEDED', 'KILLED']);
const ORDINAL_RE = /^\s*([0-9][0-9A-Za-z⭐'-]*)\.\s/;
export const LEFTOVER_REASONS = ['no-status-word', 'unknown-status-word', 'duplicate-code', 'cluster-heading'];

// 1. Entry building -------------------------------------------------------------------------------------------------------
function listTitle(line) {
  const rest = line.replace(/^\s*(?:[0-9][0-9A-Za-z⭐'-]*\.|[-*])\s+(?:~~)?\*\*`?[^*`]+`?\*\*(?:~~)?\s*/, '')
    .replace(/^(?:\([^)]*\)\s*)?`[A-Za-z_]+`\s*(?:\([^)]*\)\s*)?/, '').replace(/^[—–:-]\s*/, '');
  const plain = rest.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  const cut = plain.match(/^(.{1,160}?[.!?])(?:\s|$)/);
  return (cut ? cut[1] : plain.slice(0, 160)).trim();
}

/** Every entry (first copy of each code) with its class and reason. Pure over the read and the folder lookups. */
export function classifyEntries(text, featuresDir) {
  const read = readNarrativeRoadmap(text);
  const lines = text.split('\n');
  const counts = new Map();
  for (const e of [...read.sections, ...read.lists]) counts.set(e.code, (counts.get(e.code) || 0) + 1);
  const listLines = read.lists.map((l) => l.line).concat(read.mentions.map((l) => l.line), read.pointers.map((l) => l.line));
  const out = [], done = new Set();
  const push = (e) => { if (done.has(e.code)) return; done.add(e.code); out.push(e); };
  for (const s of read.sections) {
    const e = { code: s.code, form: 'section', line: s.line, endLine: s.endLine, bytes: s.bytes, status: s.status, title: s.title,
      priority: s.priority, lane: s.lane, kind: s.kind, severity: s.severity, target: s.target, dependsOn: s.dependsIds,
      blocks: s.blocksIds, cameFrom: s.cameFrom, group: s.group, legacyOrdinal: '' };
    if (counts.get(s.code) > 1) e.reason = 'duplicate-code';
    else if (s.statusProblem === 'no-status-line') {
      const groups = listLines.some((l) => l > s.line && l <= s.endLine);
      e.reason = groups ? 'cluster-heading' : 'no-status-word';
    } else if (s.statusProblem) e.reason = 'unknown-status-word';
    if (s.statusProblem) e.statusRaw = s.statusRaw;
    push(e);
  }
  for (const l of read.lists) {
    const raw = lines[l.line - 1];
    const ord = raw.match(ORDINAL_RE);
    const e = { code: l.code, form: 'list', line: l.line, endLine: l.line, bytes: l.bytes, status: l.status, title: listTitle(raw),
      priority: l.priority, lane: '', kind: '', severity: '', target: '', dependsOn: [], blocks: [], cameFrom: '', group: '',
      legacyOrdinal: ord ? ord[1] : '' };
    if (counts.get(l.code) > 1) e.reason = 'duplicate-code';
    push(e);
  }
  for (const e of out) {
    const dir = join(featuresDir, e.code);
    e.hasFolder = existsSync(dir);
    e.hasFeatureJson = existsSync(join(dir, 'feature.json'));
    if (e.reason) e.class = 'leftover';
    else if (CLOSED_STATUSES.has(e.status) || (e.status === 'PARKED' && !existsSync(join(dir, 'plan.md')))) e.class = 'closed';
    else e.class = 'clean';
  }
  return { entries: out, read };
}

// 2. Plan and write -------------------------------------------------------------------------------------------------------
function featureRecord(e, roadmapRel) {
  const roadmap = Object.fromEntries(Object.entries({ priority: e.priority, lane: e.lane, kind: e.kind, severity: e.severity,
    target: e.target, blocks: e.blocks.length ? e.blocks : undefined, came_from: e.cameFrom, group: e.group, form: e.form })
    .filter(([, v]) => v));
  return {
    code: e.code, description: e.title || e.code, status: e.status, ...(e.group ? { phase: e.group } : {}),
    ...(e.dependsOn.length ? { depends_on: e.dependsOn } : {}),
    ...(e.legacyOrdinal ? { legacyOrdinal: e.legacyOrdinal } : {}),
    source: `${roadmapRel}:${e.line}-${e.endLine}`, roadmap,
  };
}

/**
 * @param {{roadmapPath: string, featuresDir: string, roadmapRel?: string, write?: boolean}} opts
 * @returns {{counts: object, leftovers: object[], written: object[], skipped: object[], method: string}}
 */
export function convertNarrative(opts) {
  const featuresDir = resolve(opts.featuresDir);
  const roadmapRel = opts.roadmapRel ?? 'ROADMAP.md';
  const text = readFileSync(opts.roadmapPath, 'utf8');
  const { entries } = classifyEntries(text, featuresDir);
  const buf = Buffer.from(text, 'utf8');
  const open = entries.filter((e) => e.class !== 'closed');
  const clean = entries.filter((e) => e.class === 'clean');
  const leftovers = entries.filter((e) => e.class === 'leftover')
    .map((e) => ({ code: e.code, form: e.form, line: e.line, endLine: e.endLine, reason: e.reason, statusRaw: e.statusRaw ?? '', bytes: e.bytes, hasFolder: e.hasFolder }));
  const written = [], skipped = [];
  for (const e of clean) {
    const dir = join(featuresDir, e.code);
    const fjPath = join(dir, 'feature.json'), notesPath = join(dir, 'notes.md');
    const wantNotes = !e.hasFolder;
    if (e.hasFeatureJson) skipped.push({ code: e.code, file: 'feature.json', why: 'exists' });
    else {
      if (opts.write) writeFeature('/', featureRecord(e, roadmapRel), featuresDir, { validate: false });
      written.push({ code: e.code, file: 'feature.json' });
    }
    if (wantNotes) {
      if (existsSync(notesPath)) skipped.push({ code: e.code, file: 'notes.md', why: 'exists' });
      else {
        if (opts.write) { mkdirSync(dir, { recursive: true }); writeFileSync(notesPath, buf.subarray(e.bytes[0], e.bytes[1]).toString('utf8'), { flag: 'wx' }); }
        written.push({ code: e.code, file: 'notes.md' });
      }
    }
  }
  const reasons = {};
  for (const l of leftovers) reasons[l.reason] = (reasons[l.reason] || 0) + 1;
  const counts = {
    total: entries.length, open: open.length, closed: entries.length - open.length, clean: clean.length,
    leftover: leftovers.length, leftoverReasons: reasons,
    cleanNoFolder: clean.filter((e) => !e.hasFolder).length, cleanHasFeatureJson: clean.filter((e) => e.hasFeatureJson).length,
    filesToWrite: written.length, filesSkipped: skipped.length, wrote: !!opts.write,
  };
  return { counts, leftovers, written, skipped, method: METHOD_LINE };
}

export const METHOD_LINE = 'entries = first copy of each code over id sections and status-word list items; open = every entry not closed (closed = COMPLETE, SUPERSEDED, KILLED, or PARKED with no plan.md) plus every leftover (its status is unknown); clean = open with a canonical status word and one copy of its code; leftover reasons: no status word, unknown status word, code on the roadmap twice, id heading grouping list entries';

/** Count lines for the CLI. */
export function convertSummaryLines(res) {
  const c = res.counts;
  const r = Object.entries(c.leftoverReasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  return [
    `entries: ${c.total} total, ${c.open} open, ${c.closed} closed [method: ${res.method}]`,
    `open converted cleanly by the script: ${c.clean} (${c.cleanNoFolder} with no folder get notes.md; ${c.cleanHasFeatureJson} already have feature.json)`,
    `open left for a model: ${c.leftover} (${r})`,
    `files: ${c.filesToWrite} ${c.wrote ? 'written' : 'to write'}, ${c.filesSkipped} skipped (exist, never overwritten); ROADMAP.md not written`,
  ];
}
