/**
 * roadmap-narrative-write.js — file and flip entries of a narrative ROADMAP.md through records (SM-ROADMAP-RECORDS-1).
 *
 * A narrative roadmap (`roadmap.narrative: true`) stays the hand-written substrate; this writer adds a record beside it:
 *   - fileNarrativeEntry: writes `<features>/<ID>/feature.json` and the same entry as a generated `### ID — Title`
 *     section at the end of its phase: `phase` when given (an existing `## ` heading that is not an entry id), else the
 *     default section DEFAULT_PHASE, created once at the end of the file (ROADMAP-MIGRATE-1). Only bytes are added: the
 *     old text is kept on both sides of the insertion, checked before the rename. When the roadmap turns out to be
 *     generated from the records, the entry gets its row too and the text is what the renderer makes (roadmap-generated-entry.js).
 *   - setNarrativeStatus: flips feature.json and the section's **Status:** word together. When the section's word and
 *     feature.json already disagree (a hand edit), it refuses with the drift named and writes nothing.
 *   - narrativeDrift: every feature.json against its section (status differs, no section, no status word).
 * Both writes are atomic (tmp + rename); the roadmap is re-read before its rename and a concurrent edit refuses.
 */
import { requireLocalRecord } from './roadmap-reader/legacy-access.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, readdirSync, rmdirSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { dirname, join, resolve } from 'node:path';
import { writeFeature } from './feature-json.js';
import { replaceFile } from './replace-file.js';
import { STATUS_TOKENS } from './roadmap-heading.js';
import { isRoadmapId, splitIdHeading } from './roadmap-sections.js';
import { readNarrativeRoadmap, findSection, swapStatusWord, STATUS_LINE_RE } from './roadmap-narrative-read.js';
import { protectSweep } from './build-all-holds.js';
import { generatedRootFor, phaseTitle, renderGeneratedEntry } from './roadmap-generated-entry.js';
import { enqueueFeatureMirror } from './records-sm-mirror.js';
import { readDocument } from './key-files.js';
import { localDay } from './local-day.js';

/** Where an entry filed without a phase goes. */
export const DEFAULT_PHASE = 'Unsorted / filed';

/** A refusal: nothing was written. `code` is a short reason word, `drift` set for a status drift. */
export class NarrativeWriteRefused extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

// 1. Helpers --------------------------------------------------------------------------------------------------------------
export const sha = (s) => createHash('sha1').update(s).digest('hex');
const today = () => localDay();
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export function atomicWrite(path, text) {
  replaceFile(path, text, { flush: true });
}

/** Write the roadmap only if it still holds `expected` (sha), else refuse. */
export function writeRoadmapIfUnchanged(roadmapPath, expectedSha, next) {
  const now = readFileSync(roadmapPath, 'utf8');
  if (sha(now) !== expectedSha) throw new NarrativeWriteRefused('concurrent-edit', `${roadmapPath} changed while writing; nothing written, run again`);
  atomicWrite(roadmapPath, next);
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

// 2. Rendering ------------------------------------------------------------------------------------------------------------
/** The generated section text (no leading blank line). Label lines match the hand-filed form. */
export function renderNarrativeSection(e) {
  const head = [`**Status:** ` + '`' + e.status + '`' + ` (filed ${e.date})`];
  if (e.priority) head.push(`**Priority:** ${e.priority}`);
  if (e.severity) head.push(`**Severity:** ${e.severity}`);
  if (e.target) head.push(`**Target:** ${e.target}`);
  if (e.kind) head.push(`**Kind:** ${e.kind}`);
  if (e.lane) head.push(`**Lane:** ${e.lane}`);
  const L = [`### ${e.code} — ${e.title}`, '', head.join(' · ')];
  const links = [];
  if (e.dependsOn?.length) links.push(`**Depends On:** ${e.dependsOn.join(', ')}`);
  if (e.blocks?.length) links.push(`**Blocks:** ${e.blocks.join(', ')}`);
  if (links.length) L.push('', links.join(' · '));
  if (e.body && e.body.trim()) L.push('', e.body.replace(/\s+$/, ''));
  if (e.cameFrom) L.push('', `Came from: ${e.cameFrom}`);
  if (e.source) L.push('', `Source: ${e.source}`);
  return L.join('\n') + '\n';
}

function checkEntry(e) {
  if (!isRoadmapId(e.code)) throw new NarrativeWriteRefused('bad-code', `not a roadmap id: ${e.code}`);
  if (!e.title) throw new NarrativeWriteRefused('bad-title', 'a title is required (one line)');
  if (!STATUS_TOKENS.includes(e.status)) throw new NarrativeWriteRefused('bad-status', `status must be one of ${STATUS_TOKENS.join(', ')}`);
  if (e.status === 'COMPLETE') throw new NarrativeWriteRefused('bad-status', 'file an entry open; COMPLETE goes through set-status');
  if (/^#{1,6}\s/m.test(e.body ?? '')) throw new NarrativeWriteRefused('bad-body', 'the body may not contain a heading line (it would split the section)');
}

/** Char offset of a 1-based line. */
export function lineOffset(text, line) {
  let off = 0;
  for (let n = 1; n < line; n++) off = text.indexOf('\n', off) + 1;
  return off;
}

/** The one `## ` heading of a phase, or null when there is none. An entry id is never a phase. */
export function findPhase(read, phase) {
  if (splitIdHeading(phase, { relaxed: true })) throw new NarrativeWriteRefused('bad-phase', `"${phase}" reads as an entry id, not a phase`);
  const hits = read.clusters.filter((c) => c.level === 2 && c.heading === phase);
  if (hits.length > 1) throw new NarrativeWriteRefused('ambiguous-phase', `"${phase}" is a heading ${hits.length} times (lines ${hits.map((c) => c.line).join(', ')})`);
  return hits[0] ?? null;
}

/**
 * Put a section at the end of its phase. A phase runs to the next `#`/`## ` heading that is not an entry id (the reader's
 * `group`), so hand-filed `## ID` entries stay inside it.
 * @returns {{next: string, at: number}} the new text, and the offset where bytes were added
 */
function placeSection(old, read, phase, section) {
  const head = findPhase(read, phase);
  if (!head && phase !== DEFAULT_PHASE) {
    throw new NarrativeWriteRefused('unknown-phase', `no "## ${phase}" heading on the roadmap; use an existing one, or leave --phase out to file under "${DEFAULT_PHASE}"`);
  }
  const end = head && read.clusters.find((c) => c.level <= 2 && c.line > head.line);
  const at = end ? lineOffset(old, end.line) : old.length;
  const before = old.slice(0, at), after = old.slice(at);
  const sep = at === 0 || (after && before.endsWith('\n\n')) ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  return { at, next: before + sep + (head ? '' : `## ${phase}\n\n`) + section + (after ? '\n' : '') + after };
}

// 3. File a new entry -----------------------------------------------------------------------------------------------------
/**
 * @param {{roadmapPath: string, featuresDir: string, code: string, title: string, status?: string, priority?: string,
 *   severity?: string, target?: string, kind?: string, lane?: string, dependsOn?: string[], blocks?: string[],
 *   body?: string, cameFrom?: string, source?: string, phase?: string, date?: string, dryRun?: boolean}} args featuresDir is absolute
 * @returns {{code, phase, featureJson, section, line, addedBytes, generated, dryRun}}
 */
export function fileNarrativeEntry(args) {
  const e = { ...args, featuresDir: resolve(args.featuresDir), title: oneLine(args.title), status: (args.status ?? 'PLANNED').toUpperCase(), date: args.date ?? today(),
    dependsOn: args.dependsOn ?? [], blocks: args.blocks ?? [] };
  checkEntry(e);
  requireLocalRecord(e);
  const old = readDocument(e.roadmapPath);
  const oldSha = sha(old);
  const read = readNarrativeRoadmap(old);
  const at = read.sections.find((s) => s.code === e.code) ?? read.lists.find((s) => s.code === e.code);
  if (at) throw new NarrativeWriteRefused('exists', `${e.code} is already on the roadmap (line ${at.line}); use set-status`);
  const dir = join(e.featuresDir, e.code);
  const fjPath = join(dir, 'feature.json');
  if (existsSync(fjPath)) throw new NarrativeWriteRefused('exists', `${fjPath} already exists`);
  const section = renderNarrativeSection(e);
  const root = generatedRootFor(e.roadmapPath, e.featuresDir);
  const phase = root ? phaseTitle(oneLine(args.phase) || DEFAULT_PHASE) : oneLine(args.phase) || DEFAULT_PHASE;
  const feature = {
    code: e.code, description: e.title, status: e.status, phase, created: e.date,
    source: 'roadmap-narrative',
    ...(e.dependsOn.length ? { depends_on: e.dependsOn } : {}),
    roadmap: Object.fromEntries(Object.entries({ priority: e.priority, severity: e.severity, target: e.target, kind: e.kind,
      lane: e.lane, blocks: e.blocks.length ? e.blocks : undefined, came_from: e.cameFrom, source: e.source }).filter(([, v]) => v)),
  };
  const sweep = root ? protectSweep(root, old) : null;
  const { next, at: cut } = root
    ? { next: renderGeneratedEntry({ root, old, feature, section, sweep, body: e.body, mayAddPhase: phase === DEFAULT_PHASE }) }
    : placeSection(old, read, phase, section);
  const after = readNarrativeRoadmap(next);
  const got = findSection(after, e.code);
  if (!got || got.status !== e.status || got.title !== e.title || after.counts.sections !== read.counts.sections + 1) {
    throw new NarrativeWriteRefused('render-unreadable', `the generated section for ${e.code} does not read back (status ${got?.status ?? 'none'}); nothing written`);
  }
  if ((root ? phaseTitle(got.group) : got.group) !== phase) throw new NarrativeWriteRefused('render-unreadable', `${e.code} would read back under "${got.group}", not "${phase}"; nothing written`);
  const res = { code: e.code, phase, featureJson: fjPath, section, line: got.line, addedBytes: Buffer.byteLength(next) - Buffer.byteLength(old), generated: !!root, dryRun: !!e.dryRun };
  if (e.dryRun) return res;
  const dirExisted = existsSync(dir);
  writeFeature(root ?? dirname(e.featuresDir), feature, e.featuresDir);
  try {
    if (!root && (!next.startsWith(old.slice(0, cut)) || !next.endsWith(old.slice(cut)))) throw new NarrativeWriteRefused('not-append', 'internal: new text does not keep the old text');
    writeRoadmapIfUnchanged(e.roadmapPath, oldSha, next);
  } catch (err) {
    try { unlinkSync(fjPath); if (!dirExisted && readdirSync(dir).length === 0) rmdirSync(dir); } catch { /* best effort */ }
    throw err;
  }
  sweep?.remember(next);
  enqueueFeatureMirror(args.mirrorRoot, e.featuresDir, [e.code]); // COMP-ROADMAP-SM-MIRROR-1: no-op unless the workspace mirrors
  return res;
}

// 4. Flip a status --------------------------------------------------------------------------------------------------------
/**
 * @param {{roadmapPath: string, featuresDir: string, code: string, status: string, note?: string, dryRun?: boolean}} args
 * @returns {{code, from, to, line, featureJson, dryRun}}
 * @throws NarrativeWriteRefused (drift: the section word and feature.json disagree; nothing written)
 */
export function setNarrativeStatus(args) {
  const to = String(args.status ?? '').toUpperCase();
  if (!STATUS_TOKENS.includes(to)) throw new NarrativeWriteRefused('bad-status', `status must be one of ${STATUS_TOKENS.join(', ')}`);
  requireLocalRecord(args);
  const featuresDir = resolve(args.featuresDir);
  const fjPath = join(featuresDir, args.code, 'feature.json');
  const feature = readJson(fjPath);
  if (!feature) throw new NarrativeWriteRefused('no-record', `${fjPath} missing or unreadable: no record to flip (seed it first)`);
  const old = readDocument(args.roadmapPath);
  const oldSha = sha(old);
  const read = readNarrativeRoadmap(old);
  const copies = read.sections.filter((s) => s.code === args.code);
  if (copies.length !== 1) throw new NarrativeWriteRefused('no-section', `${args.code}: ${copies.length} sections on the roadmap (need exactly 1)`);
  const sec = copies[0];
  if (feature.code !== args.code) throw new NarrativeWriteRefused('drift', 'Feature record does not match ' + args.code);
  if (sec.status !== feature.status) {
    throw new NarrativeWriteRefused('drift', `DRIFT ${args.code}: ROADMAP.md:${sec.line} says ${sec.status ?? 'no status word'}, feature.json says ${feature.status}; nothing written (fix one by hand, then run again)`,
      { drift: { code: args.code, line: sec.line, roadmap: sec.status, record: feature.status } });
  }
  const lines = old.split('\n');
  let idx = -1;
  for (let k = sec.line; k < sec.endLine; k++) if (STATUS_LINE_RE.test(lines[k])) { idx = k; break; }
  const swapped = idx >= 0 ? swapStatusWord(lines[idx], sec.status, to, args.note) : null;
  if (swapped == null) throw new NarrativeWriteRefused('no-status-line', `${args.code}: no **Status:** line starting with ${sec.status} to flip`);
  lines[idx] = swapped;
  const next = lines.join('\n');
  const back = findSection(readNarrativeRoadmap(next), args.code);
  if (!back || back.status !== to) throw new NarrativeWriteRefused('render-unreadable', `the flipped line does not read back as ${to}`);
  const res = { code: args.code, from: sec.status, to, line: idx + 1, featureJson: fjPath, dryRun: !!args.dryRun };
  if (args.dryRun) return res;
  if (to === 'COMPLETE') {
    console.warn(`[roadmap-narrative] narrative exemption: writing ${args.code} as COMPLETE with its ROADMAP.md Status line, without a completion record (the narrative roadmap is the source of truth).`);
  }
  const prior = readFileSync(fjPath, 'utf8');
  writeFeature(dirname(featuresDir), { ...feature, status: to }, featuresDir);
  try { writeRoadmapIfUnchanged(args.roadmapPath, oldSha, next); } catch (err) { atomicWrite(fjPath, prior); throw err; }
  enqueueFeatureMirror(args.mirrorRoot, featuresDir, [args.code]); // COMP-ROADMAP-SM-MIRROR-1
  return res;
}

// 5. Drift report ---------------------------------------------------------------------------------------------------------
/** Every feature.json under featuresDir against its roadmap section. @returns {{checked, drift: object[]}} */
export function narrativeDrift({ roadmapPath, featuresDir }) {
  const read = readNarrativeRoadmap(readDocument(roadmapPath));
  const drift = [];
  let checked = 0;
  if (!existsSync(featuresDir)) return { checked, drift };
  for (const name of readdirSync(featuresDir).sort()) {
    const fj = readJson(join(featuresDir, name, 'feature.json'));
    if (!fj) continue;
    checked++;
    const code = fj.code ?? name;
    const copies = read.sections.filter((s) => s.code === code);
    const list = read.lists.find((s) => s.code === code);
    const managed = fj.source === 'roadmap-narrative';
    if (!copies.length && !list) { drift.push({ code, kind: 'no-entry', record: fj.status, managed }); continue; }
    const at = copies[0] ?? list;
    if (!at.status) drift.push({ code, kind: 'no-status-word', line: at.line, record: fj.status, managed });
    else if (at.status !== fj.status) drift.push({ code, kind: 'status-differs', line: at.line, roadmap: at.status, record: fj.status, managed });
  }
  return { checked, drift };
}
