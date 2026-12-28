/**
 * roadmap-narrative-convert.js — deterministic, idempotent converter of a narrative ROADMAP.md into feature records
 * (SM-ROADMAP-RECORDS-1, converter mode).
 *
 * No model call. Reads the roadmap with lib/roadmap-narrative-read.js and sorts every entry into:
 *   - closed: COMPLETE, SUPERSEDED, KILLED, or PARKED with no `plan.md` in its folder (left alone);
 *   - clean: open with a status word and one unambiguous code (the script converts it);
 *   - leftover: what a model must read (no status word, an unknown status word, a code on the roadmap twice, an id
 *     heading that only groups list entries), each with its reason.
 * New records are additive and open entries only: `<features>/<CODE>/feature.json` (status, title, priority,
 * depends/blocks, lane and the rest under `roadmap`, legacyOrdinal when the entry has one, `source` = the
 * ROADMAP.md line range) and, for an entry with no folder, `notes.md` holding its roadmap text verbatim. An existing
 * notes.md is never overwritten. Existing records can receive status sync and missing descriptions. ROADMAP.md is read only.
 * A rerun writes nothing new: every file it would write already exists.
 */
import { atomicWrite } from './roadmap-narrative-write.js';
import { legacyAccess } from './roadmap-reader/legacy-access.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { resolveStatusSource } from './roadmap-config.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { readDocument } from './key-files.js';
import { localDay } from './local-day.js';
import { replaceFile } from './replace-file.js';

export const CLOSED_STATUSES = new Set(['COMPLETE', 'SUPERSEDED', 'KILLED']);
const ORDINAL_RE = /^\s*([0-9][0-9A-Za-z⭐'-]*)\.\s/;
export const LEFTOVER_REASONS = ['no-status-word', 'unknown-status-word', 'duplicate-code', 'cluster-heading'];

// Title fallback: a heading with only the id has no title, so take the first sentence of the section prose.
const LABEL_LINE_RE = /^\s*(?:\*\*[A-Za-z][A-Za-z ]*:\*\*|Came from:|Risk:|Status:|Priority:|Severity:|Target:|Kind:|Lane:|Depends On:|Blocks:|Filed:)/i;
/** First sentence of a section's prose (skipping label lines, fences, checkboxes, tables, headings), at most 120 chars. '' if none. */
export function firstSentenceTitle(prose) {
  let fence = false;
  for (const raw of String(prose).split('\n')) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence || !line || LABEL_LINE_RE.test(line) || /^(#|\||- \[|>|---)/.test(line)) continue;
    const plain = line.replace(/^(?:[-*]|\d+\.)\s+/, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
    if (!plain) continue;
    const cut = plain.match(/^(.+?[.!?])(?:\s|$)/);
    const s = (cut ? cut[1] : plain).trim();
    return s.length <= 120 ? s : s.slice(0, 119).replace(/\s+\S*$/, '').trimEnd() + '…';
  }
  return '';
}

/** The record description for an entry: its heading/list title, else the first sentence of its prose, else the code. */
export const entryDescription = (e) => e.title || e.fallbackTitle || e.code;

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
  const tbuf = Buffer.from(text, 'utf8');
  const counts = new Map();
  for (const e of [...read.sections, ...read.lists]) counts.set(e.code, (counts.get(e.code) || 0) + 1);
  const listLines = read.lists.map((l) => l.line).concat(read.mentions.map((l) => l.line), read.pointers.map((l) => l.line));
  const out = [], done = new Set();
  const push = (e) => { if (done.has(e.code)) return; done.add(e.code); out.push(e); };
  for (const s of read.sections) {
    const e = { code: s.code, form: 'section', line: s.line, endLine: s.endLine, bytes: s.bytes, status: s.status, title: s.title,
      priority: s.priority, lane: s.lane, kind: s.kind, severity: s.severity, target: s.target, dependsOn: s.dependsIds,
      blocks: s.blocksIds, cameFrom: s.cameFrom, group: s.group, legacyOrdinal: '',
      fallbackTitle: s.title ? '' : firstSentenceTitle(tbuf.subarray(s.prose[0], s.prose[1]).toString('utf8')) };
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
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function featureRecord(e, roadmapRel, docsSha) {
  const roadmap = Object.fromEntries(Object.entries({ priority: e.priority, lane: e.lane, kind: e.kind, severity: e.severity,
    target: e.target, blocks: e.blocks.length ? e.blocks : undefined, came_from: e.cameFrom, group: e.group, form: e.form })
    .filter(([, v]) => v));
  return {
    code: e.code, description: entryDescription(e), status: e.status, ...(e.group ? { phase: e.group } : {}),
    updated: localDay(),
    ...(e.dependsOn.length ? { depends_on: e.dependsOn } : {}),
    ...(e.legacyOrdinal ? { legacyOrdinal: e.legacyOrdinal } : {}),
    source: { code: e.code, docs_sha: docsSha, roadmap: roadmapRel, lines: `${e.line}-${e.endLine}` }, roadmap,
  };
}

/**
 * @param {{roadmapPath: string, featuresDir: string, roadmapRel?: string, write?: boolean, statusSource?: string,
 *   docsSha?: string, outDir?: string, codes?: string[], limit?: number}} opts
 * @returns {{counts: object, leftovers: object[], written: object[], skipped: object[], method: string}}
 */
export function convertNarrative(opts) {
  const featuresDir = resolve(opts.featuresDir);
  const roadmapRel = opts.roadmapRel ?? 'ROADMAP.md';
  const text = readDocument(opts.roadmapPath);
  const { entries } = classifyEntries(text, featuresDir);
  const buf = Buffer.from(text, 'utf8');
  const source = resolveStatusSource(opts.statusSource);
  const docsSha = opts.docsSha || 'unknown';
  if (docsSha === 'unknown') console.warn('compose: narrative-convert: docs sha unknown, snapshot lines say "unknown"');
  const written = [], skipped = [];
  const open = entries.filter((e) => e.class !== 'closed');
  let selected = entries;
  if (opts.codes && opts.codes.length) selected = selected.filter((e) => opts.codes.includes(e.code));
  if (opts.limit > 0) selected = selected.slice(0, opts.limit);
  const access = legacyAccess([opts.roadmapPath, featuresDir], { write: !!opts.write });
  const held = [];
  selected = selected.filter(e => {
    const reason = access.reason(e.code);
    if (reason) { held.push({ code: e.code, reason }); return false; }
    access.check(join(featuresDir, e.code, 'feature.json'));
    access.check(join(featuresDir, e.code, 'notes.md'));
    return true;
  });
  const clean = selected.filter((e) => e.class === 'clean');
  // Plan both edits together so the preview, write receipt and final digest
  // describe the same file. Validate every selected identity before writing.
  const synced = [], filled = [], fillLeft = [], updates = [];
  for (const e of selected) {
    if (!e.hasFeatureJson) continue;
    const sync = source === 'narrative' && e.class !== 'leftover' && !!e.status;
    if (!sync && !opts.fillDescriptions) continue;
    const path = join(featuresDir, e.code, 'feature.json');
    let record, previous;
    try { previous = readFileSync(path, 'utf8'); record = JSON.parse(previous); }
    catch { console.warn(`compose: narrative-convert: ${path} unreadable, skipped`); continue; }
    if (record.code && record.code !== e.code) throw Error('Feature record does not match ' + e.code);
    const statusChange = sync && record.status !== e.status;
    if (statusChange) {
      synced.push({ code: e.code, from: record.status, to: e.status });
      console.warn(`compose: narrative-convert: ${e.code} status ${record.status} -> ${e.status} (ROADMAP.md text wins)`);
      record.status = e.status;
    }
    let descriptionChange = false;
    if (opts.fillDescriptions && (!record.description || record.description === e.code)) {
      const want = entryDescription(e);
      if (!want || want === e.code) fillLeft.push({ code: e.code, why: 'no title and no prose sentence' });
      else {
        filled.push({ code: e.code, from: record.description || '', to: want });
        record.description = want;
        descriptionChange = true;
      }
    }
    if (statusChange || descriptionChange) updates.push({ code: e.code, path, previous, record, kind: statusChange ? 'status-sync' : 'description' });
  }
  for (const { code, path, previous, record, kind } of updates) {
    if (opts.write) {
      access.check(path);
      writeRecordIfUnchanged(path, previous, record);
    }
    written.push({ code, file: 'feature.json', path, kind, ...(opts.write ? { sha256: sha256(readFileSync(path)) } : {}) });
  }
  const leftovers = entries.filter((e) => e.class === 'leftover')
    .map((e) => ({ code: e.code, form: e.form, line: e.line, endLine: e.endLine, reason: e.reason, statusRaw: e.statusRaw ?? '', bytes: e.bytes, hasFolder: e.hasFolder }));
  for (const e of clean) {
    const dir = join(featuresDir, e.code);
    const fjPath = join(dir, 'feature.json'), notesPath = join(dir, 'notes.md');
    const wantNotes = !e.hasFolder;
    if (e.hasFeatureJson) skipped.push({ code: e.code, file: 'feature.json', why: 'exists' });
    else {
      let created = true;
      if (opts.write) {
        mkdirSync(dir, { recursive: true });
        // create-only at write time: 'wx' fails if the file appeared since classification
        try { replaceFile(fjPath, JSON.stringify(featureRecord(e, roadmapRel, docsSha), null, 2) + '\n', { create: true, flush: true }); }
        catch (err) { if (err.code !== 'EEXIST') throw err; created = false; skipped.push({ code: e.code, file: 'feature.json', why: 'exists' }); }
      }
      if (created) written.push({ code: e.code, file: 'feature.json', path: fjPath, ...(opts.write ? { sha256: sha256(readFileSync(fjPath)) } : {}) });
    }
    if (wantNotes) {
      if (existsSync(notesPath)) skipped.push({ code: e.code, file: 'notes.md', why: 'exists' });
      else {
        if (opts.write) {
          mkdirSync(dir, { recursive: true });
          const head = `Snapshot of ${roadmapRel} at ${docsSha}; the roadmap text wins.\n\n`;
          replaceFile(notesPath, head + buf.subarray(e.bytes[0], e.bytes[1]).toString('utf8'), { create: true, flush: true });
        }
        written.push({ code: e.code, file: 'notes.md', path: notesPath, ...(opts.write ? { sha256: sha256(readFileSync(notesPath)) } : {}) });
      }
    }
  }
  if (opts.write && opts.outDir) {
    mkdirSync(opts.outDir, { recursive: true });
    const rows = written.map((w) => [w.code, w.path, w.sha256].join('\t'));
    writeFileSync(join(opts.outDir, 'written.tsv'), ['code\tpath\tsha256', ...rows].join('\n') + '\n');
  }
  const reasons = {};
  for (const l of leftovers) reasons[l.reason] = (reasons[l.reason] || 0) + 1;
  const counts = {
    total: entries.length, open: open.length, closed: entries.length - open.length, clean: clean.length,
    leftover: leftovers.length, leftoverReasons: reasons,
    cleanNoFolder: clean.filter((e) => !e.hasFolder).length, cleanHasFeatureJson: clean.filter((e) => e.hasFeatureJson).length,
    statusSource: source, statusSynced: synced.length, descriptionsFilled: filled.length, descriptionsLeft: fillLeft.length, selected: selected.length, filesToWrite: written.length, filesSkipped: skipped.length, wrote: !!opts.write,
  };
  return { counts, held, leftovers, written, skipped, synced, filled, fillLeft, method: METHOD_LINE };
}

// Keep the guard adjacent to each rename, even in a large conversion.
export function writeRecordIfUnchanged(path, previous, record) {
  if (readFileSync(path, 'utf8') !== previous) throw Error('Feature record changed during conversion: ' + record.code);
  atomicWrite(path, JSON.stringify(record, null, 2) + '\n');
}

export const METHOD_LINE = 'entries = first copy of each code over id sections and status-word list items; open = every entry not closed (closed = COMPLETE, SUPERSEDED, KILLED, or PARKED with no plan.md) plus every leftover (its status is unknown); clean = open with a canonical status word and one copy of its code; leftover reasons: no status word, unknown status word, code on the roadmap twice, id heading grouping list entries';

/** Count lines for the CLI. */
export function convertSummaryLines(res) {
  const c = res.counts;
  const r = Object.entries(c.leftoverReasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
  return [
    `entries: ${c.total} total, ${c.open} open, ${c.closed} closed [method: ${res.method}]`,
    `open converted cleanly by the script: ${c.clean} (${c.cleanNoFolder} with no folder get notes.md; ${c.cleanHasFeatureJson} already have feature.json)`,
    ...res.held.map(row => 'Unchanged: ' + row.reason),
    `open left for a model: ${c.leftover} (${r})`,
    `status sync (${c.statusSource}): ${c.statusSynced} existing feature.json ${c.wrote ? 'updated' : 'to update'} from the roadmap text`,
    ...(c.descriptionsFilled || c.descriptionsLeft ? [`descriptions (--fill-descriptions): ${c.descriptionsFilled} ${c.wrote ? 'filled' : 'to fill'}, ${c.descriptionsLeft} left (no title, no prose sentence)`] : []),
    `files: ${c.filesToWrite} ${c.wrote ? 'written' : 'to write'}, ${c.filesSkipped} already exist; ROADMAP.md not written`,
  ];
}
