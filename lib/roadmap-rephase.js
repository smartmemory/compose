/**
 * roadmap-rephase.js — repair entries that were recorded under the wrong phase of a narrative ROADMAP.md (ROADMAP-MIGRATE-1).
 *
 * Entries filed at the end of the file read as part of whatever phase heading came last (a history note). The repair puts
 * one phase heading in front of them and sets `phase` (and the converter's `roadmap.group`) in their feature.json.
 * Nothing else changes: no entry moves, no id and no status is touched, checked before anything is written.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { DEFAULT_PHASE, NarrativeWriteRefused, atomicWrite, findPhase, lineOffset, sha, writeRoadmapIfUnchanged } from './roadmap-narrative-write.js';
import { enqueueFeatureMirror } from './records-sm-mirror.js';
import { readDocument } from './key-files.js';

// 1. ROADMAP.md -----------------------------------------------------------------------------------------------------------
/** The text with the `to` heading in front of the first affected section; unchanged when no section is left under `from`. */
function moveHeading(old, read, { from, to, start }) {
  const under = read.sections.filter((s) => s.group === from);
  const existing = findPhase(read, to);
  const first = start ? under.find((s) => s.code === start) : under[0];
  if (!first) {
    if (existing && (!start || read.sections.some((s) => s.code === start && s.group === to))) return { next: old, line: existing.line, changed: false };
    throw new NarrativeWriteRefused('nothing-there', start ? `${start} is not under "${from}"` : `no entry reads under "${from}"`);
  }
  const at = lineOffset(old, first.line);
  let tail = old.slice(at);
  if (existing) {
    const nextHead = read.clusters.find((c) => c.level <= 2 && c.line > first.line);
    if (nextHead?.line !== existing.line) throw new NarrativeWriteRefused('phase-elsewhere', `"## ${to}" already exists at line ${existing.line}, not right after the entries to repair`);
    const cut = lineOffset(old, existing.line) - at;
    tail = tail.slice(0, cut) + tail.slice(cut).replace(/^[^\n]*\n\n?/, '');
  }
  return { next: `${old.slice(0, at)}## ${to}\n\n${tail}`, line: first.line, changed: true };
}

// 2. Records --------------------------------------------------------------------------------------------------------------
/** feature.json text with phase (and roadmap.group) changed and every other byte kept, or null when that is not possible. */
function rephaseRecord(raw, from, to) {
  const want = JSON.parse(raw);
  want.phase = to;
  if (want.roadmap?.group === from) want.roadmap.group = to;
  const next = raw.replace(/("(?:phase|group)"\s*:\s*)("(?:[^"\\]|\\.)*")/g, (m, key, value) => (JSON.parse(value) === from ? key + JSON.stringify(to) : m));
  return isDeepStrictEqual(JSON.parse(next), want) ? next : null;
}

function recordsUnder(featuresDir, from) {
  const out = [];
  for (const name of existsSync(featuresDir) ? readdirSync(featuresDir).sort() : []) {
    const path = join(featuresDir, name, 'feature.json');
    if (!existsSync(path)) continue;
    const raw = readFileSync(path, 'utf8');
    let fj;
    try { fj = JSON.parse(raw); } catch { console.warn(`[roadmap-rephase] WARNING: ${path} is not readable JSON; skipped`); continue; }
    if (fj?.phase === from) out.push({ code: fj.code ?? name, path, raw });
  }
  return out;
}

// 3. The repair -----------------------------------------------------------------------------------------------------------
/**
 * @param {{roadmapPath: string, featuresDir: string, from: string, to?: string, start?: string, write?: boolean, mirrorRoot?: string}} args
 *   start: repair this entry and the ones after it only. write: false (default) is a dry run.
 * @returns {{line: number, headingChanged: boolean, total: number, changed: string[], left: {code: string, why: string}[], wrote: boolean}}
 */
export function rephaseEntries(args) {
  const to = args.to || DEFAULT_PHASE;
  const { from } = args;
  if (!from || from === to) throw new NarrativeWriteRefused('bad-phase', '--from is required and must differ from --to');
  const featuresDir = resolve(args.featuresDir);
  const old = readDocument(args.roadmapPath);
  const read = readNarrativeRoadmap(old);
  const { next, line, changed } = moveHeading(old, read, { from, to, start: args.start });
  const after = readNarrativeRoadmap(next);
  const facts = (r) => r.sections.map((s) => [s.code, s.title, s.status, s.group === from ? to : s.group]);
  if (!isDeepStrictEqual(facts(read), facts(after))) throw new NarrativeWriteRefused('not-equal', 'internal: the repair would change an id, a status or another phase; nothing written');
  const groupOf = new Map();
  for (const s of after.sections) if (!groupOf.has(s.code)) groupOf.set(s.code, s.group);
  const edits = [], left = [];
  const records = recordsUnder(featuresDir, from);
  for (const r of records) {
    if (groupOf.get(r.code) !== to) { left.push({ code: r.code, why: groupOf.has(r.code) ? `its section reads under "${groupOf.get(r.code)}"` : 'no section on the roadmap' }); continue; }
    const text = rephaseRecord(r.raw, from, to);
    if (text) edits.push({ ...r, text }); else left.push({ code: r.code, why: 'phase could not be changed alone' });
  }
  const codes = edits.map((e) => e.code);
  if (args.write) {
    // Roadmap first: an interrupted run is finished by running the same command again.
    if (changed) writeRoadmapIfUnchanged(args.roadmapPath, sha(old), next);
    for (const e of edits) {
      if (readFileSync(e.path, 'utf8') !== e.raw) throw new NarrativeWriteRefused('concurrent-edit', `${e.path} changed while writing; run again to finish`);
      atomicWrite(e.path, e.text);
    }
    enqueueFeatureMirror(args.mirrorRoot, featuresDir, codes);
  }
  return { line, headingChanged: changed, total: records.length, changed: codes, left, wrote: !!args.write };
}
