/**
 * roadmap-archive.js — cut closed entries out of a section-style ROADMAP.md into
 * a dated archive file, and regenerate the structured records file
 * (COMP-ROADMAP-BLOCKS-1, clean-archive). Pure text work, no model call.
 *
 * Entry span = its heading line up to the next heading of level 1-3 (the same
 * boundary the section parser uses), trailing blank lines trimmed. Entry text is
 * moved byte for byte; the script never edits an entry.
 */
import { legacyAccess } from './roadmap-reader/legacy-access.js';
import { atomicWrite } from './roadmap-narrative-write.js';
import { readFileSync, readdirSync, existsSync, realpathSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { parseRoadmapSections, readField } from './roadmap-sections.js';
import { parseRoadmap } from './roadmap-parser.js';
import { readNarrativeRoadmap } from './roadmap-narrative-read.js';
import { isFeatureCode } from './feature-code.js';
import { readDocument } from './key-files.js';

export const CLOSED = new Set(['COMPLETE', 'SUPERSEDED', 'KILLED']);
export const RECORDS_FILE = 'ROADMAP_ARCHIVE_RECORDS.json';
const FENCE_RE = /^\s*```/;
const HEAD_RE = /^(#{1,3})\s+(.+?)\s*$/;
const STUB_RE = /Full deep-dive moved to \[archive\]\(archive\/([^)#]+)(#[^)]*)?\)/;

/** Heading lines (level 1-3, outside fences): [{idx, level, text}]. */
function headings(lines) {
  const out = []; let fence = false;
  lines.forEach((l, idx) => {
    if (FENCE_RE.test(l)) { fence = !fence; return; }
    if (fence) return;
    const m = l.match(HEAD_RE);
    if (m) out.push({ idx, level: m[1].length, text: m[2] });
  });
  return out;
}

const trimEnd = (lines, from, to) => { while (to > from && lines[to - 1].trim() === '') to--; return to; };

/** Parse a file into entries with spans. Entry: parser fields + start/end (0-based, end exclusive, trimmed) + fullEnd (to next heading). */
export function readEntries(text) {
  const lines = text.split('\n');
  const { entries, rejects, warnings } = parseRoadmapSections(text, { warn: () => {} });
  const hs = headings(lines);
  const endOf = (idx) => { const h = hs.find((x) => x.idx > idx); return h ? h.idx : lines.length; };
  const withSpan = entries.map((e) => {
    const start = e.line - 1; const fullEnd = endOf(start);
    return { ...e, start, fullEnd, end: trimEnd(lines, start, fullEnd), text: lines.slice(start, trimEnd(lines, start, fullEnd)).join('\n') };
  });
  return { lines, entries: withSpan, rejects, warnings, headings: hs };
}

const firstCode = (s) => (s.match(/[A-Za-z0-9][A-Za-z0-9._-]*/g) || []).find((t) => isFeatureCode(t)) || '';
const allCodes = (s) => [...new Set((s.match(/[A-Za-z0-9][A-Za-z0-9._-]*/g) || []).filter((t) => isFeatureCode(t)))];

/** Pointer stub from an earlier pass: closed entry whose status line points at an older archive. */
export function isStub(e) {
  const statusLine = e.text.split('\n').find((l) => /^\*\*Status:\*\*/.test(l)) || '';
  const body = e.text.split('\n').filter((l) => l.trim() !== '' && l.trim() !== '---');
  return CLOSED.has(e.status) && STUB_RE.test(statusLine) && body.length <= 3;
}

/**
 * Plan the move. Returns { move, stubs, stay, kept:[{code,status,reason,children}] }.
 * A closed entry stays when any span that is not itself a parsed closed entry
 * (open entry, rejected heading) carries `**Parent:**` naming it.
 */
export function planArchive(text, access) {
  const r = readEntries(text);
  // A cut takes every line through the next heading. Keep the whole span
  // if it includes another workspace's list item or nested section.
  const held = [], closedSpans = new Set();
  const embedded = new Map();
  if (access?.member) {
    const read = readNarrativeRoadmap(text);
    for (const row of [...read.sections, ...read.lists, ...read.pointers, ...read.duplicates]) {
      const reason = access.reason(row.code);
      if (reason) embedded.set(row.line - 1, reason);
    }
  }
  for (const e of r.entries) {
    if (!CLOSED.has(e.status)) continue;
    let reason = access?.reason(e.code);
    for (let i = e.start + 1; !reason && embedded.size && i < e.fullEnd; i++) reason = embedded.get(i);
    if (reason) held.push({ code: e.code, line: e.line, reason });
    else closedSpans.add(e.start);
  }
  const childrenOf = new Map();
  const spans = [...r.entries.map((e) => ({ start: e.start, end: e.fullEnd, code: e.code })),
    ...r.rejects.map((x) => ({ start: x.line - 1, end: (r.headings.find((h) => h.idx > x.line - 1) || { idx: r.lines.length }).idx, code: x.heading.split(/\s/)[0] }))];
  for (const s of spans) {
    if (closedSpans.has(s.start)) continue;
    const block = r.lines.slice(s.start, s.end).join('\n');
    const pm = block.match(/^\*\*Parent:\*\*\s*(.*)$/m);
    const parent = pm ? firstCode(pm[1]) : '';
    if (parent) childrenOf.set(parent, [...(childrenOf.get(parent) || []), s.code]);
  }
  const move = [], stubs = [], kept = [];
  for (const e of r.entries) {
    if (!closedSpans.has(e.start)) continue;
    if (childrenOf.has(e.code)) { kept.push({ code: e.code, status: e.status, line: e.line, children: childrenOf.get(e.code) }); continue; }
    (isStub(e) ? stubs : move).push(e);
  }
  return { r, move, stubs, kept, held };
}

/** Cut spans (start..fullEnd) of the given entries from the roadmap text. */
export function cutSpans(text, victims) {
  const lines = text.split('\n');
  const drop = new Set();
  for (const e of victims) for (let k = e.start; k < e.fullEnd; k++) drop.add(k);
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

const anchor = (s) => s.toLowerCase().replace(/[`*]/g, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/ /g, '-');
const hash = (s) => createHash('sha256').update(s).digest('hex');

/** Render the archive file from entries [{code,status,description,text}] and stub texts. */
export function renderArchive({ date, entries, stubs, removedLines, from }) {
  const by = {}; for (const e of entries) by[e.status] = (by[e.status] || 0) + 1;
  const parts = Object.entries(by).sort().map(([k, v]) => `${k} ${v}`).join(', ');
  const L = [`# ROADMAP Archive — Closed Entries (${date})`, '',
    `Archived from \`docs/ROADMAP.md\` (${from}). Each entry was \`COMPLETE\`, \`SUPERSEDED\` or \`KILLED\` and is moved here text unchanged, in roadmap order. Nothing is left behind in the roadmap: an id named by an open entry is found here (or in an older archive file) by searching for its heading.`, '',
    `Structured copy of this and the older archive files: \`${RECORDS_FILE}\` (derived, regenerated by \`compose roadmap archive\`, never hand-edited). This text file stays the source of truth.`, '',
    `**${entries.length} entries archived (${parts}); ${stubs.length} old one-line pointer stubs removed (verbatim at the end).${removedLines ? ` ${removedLines} lines moved out of the live ROADMAP.` : ''}**`, '', '---', '', '## Index', ''];
  for (const e of entries) L.push(`- [${e.code}](#${anchor(e.text.split('\n')[0].replace(/^#+\s*/, ''))}) — ${e.status}${e.description ? ` — ${e.description.replace(/\s+/g, ' ').slice(0, 100)}` : ''}`);
  L.push('', '---', '');
  for (const e of entries) L.push(e.text, '');
  L.push('## Removed pointer stubs', '', 'One-line pointers an earlier archive pass left in the roadmap. The full entry for each is in the older archive file its link names.', '', '```markdown');
  for (const s of stubs) L.push(s, '');
  L.push('```', '');
  return L.join('\n');
}

/** Read an archive file this tool wrote: its entries and the stub block. */
export function readArchiveFile(path) {
  return parseArchive(readDocument(path));
}

function parseArchive(text) {
  const r = readEntries(text);
  const m = text.match(/^## Removed pointer stubs[\s\S]*?```markdown\n([\s\S]*?)\n```/m);
  const stubText = m ? m[1].replace(/\n+$/, '') : '';
  const stubs = stubText ? stubText.split(/\n(?=#{2,3} )/).map((s) => s.replace(/\n+$/, '')) : [];
  return { entries: r.entries, stubs };
}

function dateOf(text) { return [...new Set(text.match(/\b20\d\d-\d\d-\d\d\b/g) || [])].sort(); }

/** One record in the parser's shape plus the migration fields. */
export function toRecord(e, file, lines) {
  const statusLine = e.text.split('\n').find((l) => /^\*\*Status:\*\*/.test(l)) || '';
  const fld = (n) => readField(e.text, n);
  return {
    code: e.code, description: e.description, status: e.status, phaseId: e.phaseId, position: e.position,
    initiative: e.initiative, lane: e.lane, blocks: e.blocks, line: e.line,
    dates: { status_line: dateOf(statusLine), filed: dateOf(fld('Filed'))[0] || '', shipped: dateOf(fld('Shipped'))[0] || '', all: dateOf(e.text) },
    links: {
      urls: [...new Set([...e.text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]))],
      depends_on: allCodes(fld('Depends On')), blocks: allCodes(fld('Blocks')),
      parent: firstCode(fld('Parent')), related: allCodes(fld('Related')),
    },
    source: { file, line_start: e.start + 1, line_end: e.end },
    text: e.text,
  };
}

/** Regenerate the records file from every ROADMAP_ARCHIVE_*.md in archiveDir. Returns {records, rejects, path, summary}. */
export function writeRecords(archiveDir) {
  const files = readdirSync(archiveDir).filter((f) => /^ROADMAP_ARCHIVE_.*\.md$/.test(f)).sort();
  const records = [], rejects = [], sources = [], pointers = [];
  for (const f of files) {
    const text = readDocument(join(archiveDir, f));
    const r = readEntries(text);
    sources.push({ file: f, sha256: hash(text), lines: r.lines.length, parsed: r.entries.length });
    for (const e of r.entries) records.push(toRecord(e, f, r.lines));
    const seen = new Set(r.entries.map((e) => e.start)), rej = new Map(r.rejects.map((x) => [x.line - 1, x]));
    for (const h of r.headings) {
      if (h.level !== 3 || seen.has(h.idx)) continue;
      const x = rej.get(h.idx);
      rejects.push({ file: f, line: h.idx + 1, heading: h.text.slice(0, 120), reason: x ? x.reason : 'not-an-entry (no id heading or no **Status:** line)' });
    }
    if (/Removed pointer stubs/.test(text)) {
      for (const s of readArchiveFile(join(archiveDir, f)).stubs) {
        const m = s.match(/^#{2,3}\s+(\S+)/); const st = s.match(STUB_RE);
        pointers.push({ code: m ? m[1] : '', resolves_to: st ? st[1] + (st[2] || '') : '', file: f, text: s });
      }
    }
  }
  const byReason = {}; for (const x of rejects) byReason[x.reason] = (byReason[x.reason] || 0) + 1;
  const out = {
    _header: {
      source_of_truth: 'the text archive files listed in sources; this file is derived',
      generated_by: 'compose roadmap archive (lib/roadmap-archive.js); regenerate, never hand-edit',
      record_shape: 'section-parse record (code, description, status, phaseId, position, initiative, lane, blocks, line) plus dates, links, source, text',
      shape_gaps_for_migration: ['priority, depends-on text, feature doc, value spike and other **Field:** lines are not separate fields: they are inside text (depends_on, blocks, parent, related ids are extracted into links)',
        'line and position are relative to the archive file the record came from, not to ROADMAP.md at archive time',
        'phaseId is the group heading nearest above in that file, so it is empty or the Index for most archive records'],
      sources, counts: { records: records.length, rejects: rejects.length, pointer_stubs: pointers.length, rejects_by_reason: byReason },
    },
    records, pointers, rejects,
  };
  const path = join(archiveDir, RECORDS_FILE);
  atomicWrite(path, JSON.stringify(out, null, 2) + '\n');
  return { path, records: records.length, rejects: rejects.length, byReason, pointers: pointers.length, sources };
}

/** Move newly closed entries to the dated archive, rewrite the roadmap, regenerate records. */
export function runArchive({ roadmapPath, archiveDir, date, dryRun = false, from = 'archive pass' }) {
  const destination = realpathSync(roadmapPath);
  const text = readDocument(destination);
  const access = legacyAccess([roadmapPath, archiveDir], { write: !dryRun });
  const plan = planArchive(text, access);
  const file = join(archiveDir, `ROADMAP_ARCHIVE_${date}_closed-entries.md`);
  access.check(file);
  access.check(join(archiveDir, RECORDS_FILE));
  const previous = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const prior = previous === null ? { entries: [], stubs: [] } : parseArchive(previous);
  // A crash after the archive rename leaves the exact batch at its tail.
  // Only resume a byte-identical batch. A different entry with that ID is a conflict.
  const tailMatches = (rows, batch, body) => batch.length <= rows.length &&
    batch.every((row, i) => row.text === body(rows[rows.length - batch.length + i]));
  const resume = tailMatches(prior.entries, plan.move, row => row.text) && tailMatches(prior.stubs, plan.stubs, text => text);
  const baseline = resume ? {
    entries: prior.entries.slice(0, prior.entries.length - plan.move.length),
    stubs: prior.stubs.slice(0, prior.stubs.length - plan.stubs.length),
  } : prior;
  const entries = [...baseline.entries, ...plan.move];
  const stubs = [...baseline.stubs, ...plan.stubs.map((e) => e.text)];
  const victims = [...plan.move, ...plan.stubs];
  const after = cutSpans(text, victims);
  const countBy = (xs) => xs.reduce((m, e) => ((m[e.status] = (m[e.status] || 0) + 1), m), {});
  const summary = {
    moved: plan.move.length, movedByStatus: countBy(plan.move), stubsRemoved: plan.stubs.length,
    closedTableRows: parseRoadmap(text).filter(row => CLOSED.has(row.status)).length,
    held: plan.held, kept: plan.kept, linesBefore: text.split('\n').length, linesAfter: after.split('\n').length, file,
  };
  if (dryRun) return { summary, plan, written: false };
  mkdirSync(archiveDir, { recursive: true });
  if (victims.length === 0) return { summary, plan, written: false, rec: writeRecords(archiveDir) };
  const removedLines = summary.linesBefore - summary.linesAfter;
  // A second pass on the same day must retain every earlier entry. Do not
  // regenerate an edited archive if doing so would discard handwritten text.
  if (previous !== null) {
    const oldFrom = previous.match(/Archived from .*? \((.*)\)\. Each entry was/)?.[1];
    const oldLines = Number(previous.match(/(\d+) lines moved out of the live ROADMAP/)?.[1] ?? 0);
    if (renderArchive({ date, ...prior, removedLines: oldLines, from: oldFrom }) !== previous)
      throw Error('Archive contains unrecognized changes. Preserve it and choose a new archive date.');
  }
  const seen = new Set(baseline.entries.map(e => e.code));
  const overlap = plan.move.filter(e => seen.has(e.code));
  if (overlap.length) throw Error('Archive conflicts with an earlier entry: overlap=' + overlap.length);
  const next = resume ? previous : renderArchive({ date, entries, stubs, removedLines, from });
  const args = { beforeText: text, afterText: after, archiveDir, file, prior: baseline };
  const check = verifyNoLoss({ ...args, candidate: next });
  if (!check.ok) throw Error('Archive refused before writing: ' + check.line);
  if (realpathSync(roadmapPath) !== destination || readFileSync(destination, 'utf8') !== text || (existsSync(file) ? readFileSync(file, 'utf8') : null) !== previous)
    throw Error('Roadmap or archive changed during the archive check.');
  if (!resume) atomicWrite(file, next);
  atomicWrite(destination, after);
  const rec = writeRecords(archiveDir);
  const proof = verifyNoLoss({ ...args, afterText: readFileSync(roadmapPath, 'utf8') });
  return { summary, plan, written: true, rec, proof };
}

/** Consistency check. Returns findings [{file,line,reason,heading}]. */
export function checkRoadmap({ roadmapPath, archiveDir }) {
  const findings = [];
  const roadmap = readDocument(roadmapPath);
  const r = readEntries(roadmap);
  const name = basename(roadmapPath);
  for (const x of r.rejects) findings.push({ file: name, line: x.line, reason: x.reason, heading: x.heading.slice(0, 80) });
  const ids = new Map(r.entries.map((e) => [e.code, `${name}:${e.line}`]));
  const files = existsSync(archiveDir) ? readdirSync(archiveDir).filter((f) => /^ROADMAP_ARCHIVE_.*\.md$/.test(f)).sort() : [];
  for (const f of files) {
    const a = readEntries(readDocument(join(archiveDir, f)));
    for (const e of a.entries) {
      if (ids.has(e.code)) findings.push({ file: f, line: e.line, reason: 'duplicate-id-across', heading: `${e.code} (also at ${ids.get(e.code)})` });
      else ids.set(e.code, `${f}:${e.line}`);
    }
  }
  return findings;
}

/** No-loss proof: ids before = ids after + archived; moved text byte-equal; stub ids live in an older archive. */
export function verifyNoLoss({ beforeText, afterText, archiveDir, file, prior = { entries: [], stubs: [] }, candidate }) {
  const before = readEntries(beforeText), after = readEntries(afterText);
  const parsed = candidate === undefined ? readArchiveFile(file) : parseArchive(candidate);
  if (prior.entries.some((e, i) => e.text !== parsed.entries[i]?.text) ||
      prior.stubs.some((stub, i) => stub !== parsed.stubs[i]))
    throw Error('Archive would change previously archived entries.');
  const arch = { entries: parsed.entries.slice(prior.entries.length) };
  const stubs = parsed.stubs.slice(prior.stubs.length);
  const stubIds = stubs.map((s) => (s.match(/^#{2,3}\s+(\S+)/) || [])[1]);
  const older = new Set(prior.entries.map((e) => e.code));
  for (const f of readdirSync(archiveDir).filter((x) => /^ROADMAP_ARCHIVE_.*\.md$/.test(x) && join(archiveDir, x) !== file))
    for (const e of readEntries(readDocument(join(archiveDir, f))).entries) older.add(e.code);
  const B = new Set(before.entries.map((e) => e.code)), A = new Set(after.entries.map((e) => e.code));
  const X = new Set(arch.entries.map((e) => e.code));
  const lost = [...B].filter((c) => !A.has(c) && !X.has(c) && !(stubIds.includes(c) && older.has(c)));
  const extra = [...A, ...X].filter((c) => !B.has(c));
  const overlap = [...A].filter((c) => X.has(c)).concat([...X].filter((c) => older.has(c)));
  const orig = new Map(before.entries.map((e) => [e.code, e.text]));
  const diff = arch.entries.filter((e) => orig.get(e.code) !== e.text).map((e) => e.code);
  const stubDiff = stubs.filter((s) => !beforeText.includes(s));
  const noOlder = stubIds.filter((c) => !older.has(c));
  const ok = !lost.length && !extra.length && !overlap.length && !diff.length && !stubDiff.length && !noOlder.length;
  return { ok, idsBefore: B.size, idsAfter: A.size, idsArchived: X.size, stubIds: stubIds.length, lost, extra, overlap, textDiff: diff, stubTextDiff: stubDiff.length, stubsWithoutOlderArchive: noOlder,
    line: `ids before=${B.size} after=${A.size} archived=${X.size} stubs(in older archives)=${stubIds.length} lost=${lost.length} extra=${extra.length} overlap=${overlap.length} text-diff=${diff.length} stub-text-diff=${stubDiff.length} stub-without-older=${noOlder.length} => ${ok ? 'NO LOSS' : 'LOSS'}` };
}
