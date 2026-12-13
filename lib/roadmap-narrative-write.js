/**
 * roadmap-narrative-write.js — file and flip entries of a narrative ROADMAP.md through records (SM-ROADMAP-RECORDS-1).
 *
 * A narrative roadmap (`roadmap.narrative: true`) stays the hand-written substrate; this writer adds a record beside it:
 *   - fileNarrativeEntry: writes `<features>/<ID>/feature.json` and appends the same entry as a generated
 *     `### ID — Title` section with its bold label lines at the end of ROADMAP.md, where filings go by hand.
 *     Only bytes are added: the old text is a prefix of the new one, checked before the rename.
 *   - setNarrativeStatus: flips feature.json and the section's **Status:** word together. When the section's word and
 *     feature.json already disagree (a hand edit), it refuses with the drift named and writes nothing.
 *   - narrativeDrift: every feature.json against its section (status differs, no section, no status word).
 * Both writes are atomic (tmp + rename); the roadmap is re-read before its rename and a concurrent edit refuses.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, rmdirSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { join, resolve } from 'node:path';
import { writeFeature } from './feature-json.js';
import { STATUS_TOKENS } from './roadmap-heading.js';
import { isRoadmapId } from './roadmap-sections.js';
import { readNarrativeRoadmap, findSection, STATUS_LINE_RE } from './roadmap-narrative-read.js';
import { enqueueFeatureMirror } from './records-sm-mirror.js';

/** A refusal: nothing was written. `code` is a short reason word, `drift` set for a status drift. */
export class NarrativeWriteRefused extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

// 1. Helpers --------------------------------------------------------------------------------------------------------------
const sha = (s) => createHash('sha1').update(s).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function atomicWrite(path, text) {
  const tmp = `${path}.tmp.${process.pid}`;
  try { writeFileSync(tmp, text); renameSync(tmp, path); } catch (err) { try { unlinkSync(tmp); } catch { /* none */ } throw err; }
}

/** Write the roadmap only if it still holds `expected` (sha), else refuse. */
function writeRoadmapIfUnchanged(roadmapPath, expectedSha, next) {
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

// 3. File a new entry -----------------------------------------------------------------------------------------------------
/**
 * @param {{roadmapPath: string, featuresDir: string, code: string, title: string, status?: string, priority?: string,
 *   severity?: string, target?: string, kind?: string, lane?: string, dependsOn?: string[], blocks?: string[],
 *   body?: string, cameFrom?: string, source?: string, date?: string, dryRun?: boolean}} args featuresDir is absolute
 * @returns {{code, featureJson, section, line, addedBytes, dryRun}}
 */
export function fileNarrativeEntry(args) {
  const e = { ...args, featuresDir: resolve(args.featuresDir), title: oneLine(args.title), status: (args.status ?? 'PLANNED').toUpperCase(), date: args.date ?? today(),
    dependsOn: args.dependsOn ?? [], blocks: args.blocks ?? [] };
  checkEntry(e);
  const old = readFileSync(e.roadmapPath, 'utf8');
  const oldSha = sha(old);
  const read = readNarrativeRoadmap(old);
  const at = read.sections.find((s) => s.code === e.code) ?? read.lists.find((s) => s.code === e.code);
  if (at) throw new NarrativeWriteRefused('exists', `${e.code} is already on the roadmap (line ${at.line}); use set-status`);
  const dir = join(e.featuresDir, e.code);
  const fjPath = join(dir, 'feature.json');
  if (existsSync(fjPath)) throw new NarrativeWriteRefused('exists', `${fjPath} already exists`);
  const section = renderNarrativeSection(e);
  const sep = old.length === 0 ? '' : old.endsWith('\n') ? '\n' : '\n\n';
  const next = old + sep + section;
  const after = readNarrativeRoadmap(next);
  const got = findSection(after, e.code);
  if (!got || got.status !== e.status || got.title !== e.title || after.counts.sections !== read.counts.sections + 1) {
    throw new NarrativeWriteRefused('render-unreadable', `the generated section for ${e.code} does not read back (status ${got?.status ?? 'none'}); nothing written`);
  }
  const feature = {
    code: e.code, description: e.title, status: e.status, ...(got.group ? { phase: got.group } : {}), created: e.date,
    source: 'roadmap-narrative',
    ...(e.dependsOn.length ? { depends_on: e.dependsOn } : {}),
    roadmap: Object.fromEntries(Object.entries({ priority: e.priority, severity: e.severity, target: e.target, kind: e.kind,
      lane: e.lane, blocks: e.blocks.length ? e.blocks : undefined, came_from: e.cameFrom, source: e.source }).filter(([, v]) => v)),
  };
  const res = { code: e.code, featureJson: fjPath, section, line: got.line, addedBytes: Buffer.byteLength(next) - Buffer.byteLength(old), dryRun: !!e.dryRun };
  if (e.dryRun) return res;
  const dirExisted = existsSync(dir);
  writeFeature('/', feature, e.featuresDir);
  try {
    if (!next.startsWith(old)) throw new NarrativeWriteRefused('not-append', 'internal: new text does not keep the old text');
    writeRoadmapIfUnchanged(e.roadmapPath, oldSha, next);
  } catch (err) {
    try { unlinkSync(fjPath); if (!dirExisted && readdirSync(dir).length === 0) rmdirSync(dir); } catch { /* best effort */ }
    throw err;
  }
  enqueueFeatureMirror(args.mirrorRoot, e.featuresDir, [e.code]); // COMP-ROADMAP-SM-MIRROR-1: no-op unless the workspace mirrors
  return res;
}

// 4. Flip a status --------------------------------------------------------------------------------------------------------
/** Replace the status word in one status line, keeping its style (backticks, the text after it). */
export function swapStatusWord(line, from, to, note = '') {
  const m = line.match(STATUS_LINE_RE);
  if (!m) return null;
  const pre = line.slice(0, line.length - m[1].length);
  const re = new RegExp(`^([\\s→>:-]*(?:\\*\\*)?` + '`?' + `)${from}\\b`, 'i');
  if (!re.test(m[1])) return null;
  const tail = m[1].replace(re, (_x, lead) => lead + to);
  if (!note) return pre + tail;
  const cut = tail.indexOf(to) + to.length + (tail[tail.indexOf(to) + to.length] === '`' ? 1 : 0);
  return pre + tail.slice(0, cut) + ` (${oneLine(note)})` + tail.slice(cut);
}

/**
 * @param {{roadmapPath: string, featuresDir: string, code: string, status: string, note?: string, dryRun?: boolean}} args
 * @returns {{code, from, to, line, featureJson, dryRun}}
 * @throws NarrativeWriteRefused (drift: the section word and feature.json disagree; nothing written)
 */
export function setNarrativeStatus(args) {
  const to = String(args.status ?? '').toUpperCase();
  if (!STATUS_TOKENS.includes(to)) throw new NarrativeWriteRefused('bad-status', `status must be one of ${STATUS_TOKENS.join(', ')}`);
  const featuresDir = resolve(args.featuresDir);
  const fjPath = join(featuresDir, args.code, 'feature.json');
  const feature = readJson(fjPath);
  if (!feature) throw new NarrativeWriteRefused('no-record', `${fjPath} missing or unreadable: no record to flip (seed it first)`);
  const old = readFileSync(args.roadmapPath, 'utf8');
  const oldSha = sha(old);
  const read = readNarrativeRoadmap(old);
  const copies = read.sections.filter((s) => s.code === args.code);
  if (copies.length !== 1) throw new NarrativeWriteRefused('no-section', `${args.code}: ${copies.length} sections on the roadmap (need exactly 1)`);
  const sec = copies[0];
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
  writeFeature('/', { ...feature, status: to }, featuresDir);
  try { writeRoadmapIfUnchanged(args.roadmapPath, oldSha, next); } catch (err) { atomicWrite(fjPath, prior); throw err; }
  enqueueFeatureMirror(args.mirrorRoot, featuresDir, [args.code]); // COMP-ROADMAP-SM-MIRROR-1
  return res;
}

// 5. Drift report ---------------------------------------------------------------------------------------------------------
/** Every feature.json under featuresDir against its roadmap section. @returns {{checked, drift: object[]}} */
export function narrativeDrift({ roadmapPath, featuresDir }) {
  const read = readNarrativeRoadmap(readFileSync(roadmapPath, 'utf8'));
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
