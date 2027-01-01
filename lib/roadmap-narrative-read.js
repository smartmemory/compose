/**
 * roadmap-narrative-read.js — the lossless reader of a hand-written (narrative) ROADMAP.md (SM-ROADMAP-RECORDS-1).
 *
 * The stock table parser (lib/roadmap-parser.js) reads a narrative roadmap as zero named features; the section parser
 * (lib/roadmap-sections.js) and the records builder read entries but keep no byte ranges and few label lines. This reader
 * keeps what a migration needs, read-only and pure on its input text:
 *   - sections: a ##..#### heading whose first token is a roadmap id (`### CODE — Title`, `## BUG-X`, `### X - Title`),
 *     with code, title, status word, priority, lane, kind, severity, target, depends/blocks, came-from and the byte
 *     range of the whole section and of its prose (the text under the heading). A section runs to the next heading of
 *     the same or a higher level, or to the next id heading at any level (filed bugs mix ## and ### at the file's end).
 *   - list entries: a numbered or bulleted item whose first bold token is an id (`1. **ID** `PLANNED` — ...`);
 *     with a status word = an entry, none = a mention, an id that also has a section = a pointer.
 *   - clusters: every heading that is not an id heading (groups, banners, history).
 * A status is a canonical word or null with the reason (no status line, an unknown word); never a sentence fragment.
 * Nothing is dropped: duplicates are listed with both lines.
 */
import { Buffer } from 'node:buffer';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fenceReader } from './roadmap-fence.js';
import { splitIdHeading } from './roadmap-sections.js';
import { STATUS_TOKENS } from './roadmap-heading.js';

// 1. Shapes ---------------------------------------------------------------------------------------------------------------
const HEADING_RE = /^(#{1,4})\s+(.+?)\s*$/;
export const STATUS_LINE_RE = /^\*\*Status(?: \([^)]*\))?:\*\*\s*([^\n]*)$/;
const LIST_ITEM_RE = /^\s*(?:[0-9][0-9A-Za-z⭐'-]*\.|[-*])\s+(?:~~)?\*\*`?([A-Z][A-Z0-9.-]*-[A-Z0-9.-]*[A-Z0-9])`?\*\*(?:~~)?\s*([^\n]*)$/;
const LIST_STATUS_RE = /^(?:\([^)]*\)\s*)?`([A-Za-z_]+)`/;
const CAME_FROM_RE = /^Came from:\s*(.+?)\s*$/m;
export const STATUS_ALIASES = { OPEN: 'PLANNED', SPLIT: 'SUPERSEDED' };
export const OPEN_STATUSES = new Set(['PLANNED', 'IN_PROGRESS', 'PARTIAL', 'BLOCKED']);
const STATUS_SET = new Set(STATUS_TOKENS);
export const FIELD_NAMES = { priority: ['Priority'], lane: ['Lane'], kind: ['Kind'], severity: ['Severity'], target: ['Target'],
  depends: ['Depends On', 'Depends on'], blocks: ['Blocks'] };

export const METHOD = {
  sections: '##..#### heading whose first token is a roadmap id, outside code fences; range to the next heading of the same or higher level or the next id heading',
  status: 'first **Status:** / **Status (x):** line of the section (struck words, bold and backticks removed), else a backticked status word on the heading; only a canonical word or an alias counts',
  lists: 'numbered or bulleted item whose first bold token is an id; a backticked status word after it = entry, none = mention, id with a section = pointer',
  clusters: 'every #..#### heading outside code fences that is not an id heading',
  orphans: 'open status (PLANNED, IN_PROGRESS, PARTIAL, BLOCKED) and no <features>/<ID> folder; size = bytes of the section (or the list line)',
};

// 2. Small readers --------------------------------------------------------------------------------------------------------
/** The status word of raw status text: {status, alias?} or {status: null, problem, raw}. */
export function statusWord(raw) {
  const clean = String(raw).replace(/~~.*?~~/g, '').replace(/\*\*/g, '').replace(/`/g, '').replace(/^[\s→>:-]+/, '');
  const m = clean.match(/^([A-Za-z_]+)/);
  const word = m ? m[1].toUpperCase() : '';
  if (STATUS_SET.has(word)) return { status: word };
  if (STATUS_ALIASES[word]) return { status: STATUS_ALIASES[word], alias: word };
  return { status: null, problem: 'unknown-status-word', raw: String(raw).slice(0, 60) };
}

/** `**Name:** value` anywhere in text; the value ends at the next bold label, a ' · ' separator, or the line end. */
export function labelValue(text, names) {
  for (const name of names) {
    const re = new RegExp(String.raw`\*\*${name}:\*\*[ \t]*(.*?)(?=[ \t]*(?:·|\|)?[ \t]*\*\*[A-Za-z][^*\n]{0,40}:\*\*|[ \t]+·[ \t]|$)`, 'm');
    const m = text.match(re);
    if (m) return m[1].replace(/\s+/g, ' ').trim().replace(/[.;,·]+$/, '').trim();
  }
  return '';
}

/** Ids named in a depends/blocks value (`A-1, B-2 (why)`). */
export function idsIn(value) {
  return [...new Set((value.match(/\b[A-Z][A-Z0-9.]*(?:-[A-Z0-9][A-Z0-9.]*)+\b/g) ?? []).filter((x) => !x.endsWith('.')))];
}

function lineTable(text) {
  const lines = text.split('\n');
  const starts = new Array(lines.length);
  let off = 0;
  for (let i = 0; i < lines.length; i++) { starts[i] = off; off += Buffer.byteLength(lines[i], 'utf8') + 1; }
  return { lines, starts, total: Buffer.byteLength(text, 'utf8') };
}

function scan(lines) {
  const heads = [], items = [];
  const inFence = fenceReader();
  lines.forEach((line, idx) => {
    if (inFence(line)) return;
    const h = line.match(HEADING_RE);
    if (h) {
      const id = h[1].length >= 2 ? splitIdHeading(h[2], { relaxed: true }) : null;
      heads.push({ idx, level: h[1].length, text: h[2], id });
      return;
    }
    const li = line.match(LIST_ITEM_RE);
    if (li) items.push({ idx, code: li[1], rest: li[2] });
  });
  return { heads, items };
}

// Edit exactly the token the reader recognizes, even if a note repeats it.
export function swapListStatusWord(line, word, to) {
  const rest = line.match(LIST_ITEM_RE)?.[2];
  const token = rest?.match(LIST_STATUS_RE);
  if (!token || token[1].toUpperCase() !== word) return line;
  const end = line.length - rest.length + token[0].length - 1;
  return line.slice(0, end - token[1].length) + to + line.slice(end);
}

function sectionStatus(body, headingText, trailingStatusOnly) {
  const statusLine = body.find((l) => STATUS_LINE_RE.test(l));
  if (statusLine) return statusWord(statusLine.match(STATUS_LINE_RE)[1]);
  const pattern = trailingStatusOnly ? /`([A-Za-z_]+)`(?:\s+\([^)]*\))?\s*$/g : /`([A-Za-z_]+)`/g;
  const inline = [...headingText.matchAll(pattern)].map((x) => statusWord(x[1])).filter((x) => x.status);
  return inline.length ? inline[inline.length - 1] : { status: null, problem: 'no-status-line' };
}

// 3. The reader -----------------------------------------------------------------------------------------------------------
/**
 * @param {string} text ROADMAP.md text
 * @returns {{sections: object[], lists: object[], mentions: object[], pointers: object[], clusters: object[],
 *   duplicates: object[], counts: object, method: object}}
 */
export function readNarrativeRoadmap(text, { trailingStatusOnly = false } = {}) {
  const { lines, starts, total } = lineTable(text);
  const byteAt = (i) => (i < lines.length ? starts[i] : total);
  const { heads, items } = scan(lines);
  const sections = [], clusters = [], duplicates = [];
  const seen = new Map();
  let group = '';
  heads.forEach((h, i) => {
    let j = i + 1;
    while (j < heads.length && heads[j].level > h.level && !heads[j].id) j++;
    const endIdx = j < heads.length ? heads[j].idx : lines.length;
    if (!h.id) {
      if (h.level <= 2) group = h.text;
      clusters.push({ line: h.idx + 1, level: h.level, heading: h.text });
      return;
    }
    const body = [];
    const inFence = fenceReader();
    for (let k = h.idx + 1; k < endIdx; k++) if (!inFence(lines[k])) body.push(lines[k]);
    const block = body.join('\n');
    const st = sectionStatus(body, h.text, trailingStatusOnly);
    const depends = labelValue(block, FIELD_NAMES.depends), blocks = labelValue(block, FIELD_NAMES.blocks);
    const cf = block.match(CAME_FROM_RE);
    const e = {
      code: h.id.code, title: h.id.title, level: h.level, line: h.idx + 1, endLine: endIdx, group,
      status: st.status, ...(st.alias ? { statusAlias: st.alias } : {}),
      ...(st.problem ? { statusProblem: st.problem, statusRaw: st.raw ?? '' } : {}),
      priority: labelValue(block, FIELD_NAMES.priority), lane: labelValue(block, FIELD_NAMES.lane), kind: labelValue(block, FIELD_NAMES.kind),
      severity: labelValue(block, FIELD_NAMES.severity), target: labelValue(block, FIELD_NAMES.target),
      depends, blocks, dependsIds: idsIn(depends), blocksIds: idsIn(blocks), cameFrom: cf ? cf[1] : '',
      bytes: [byteAt(h.idx), byteAt(endIdx)], prose: [byteAt(h.idx + 1), byteAt(endIdx)],
    };
    if (seen.has(e.code)) duplicates.push({ code: e.code, line: e.line, firstLine: seen.get(e.code).line, form: 'section' });
    else seen.set(e.code, e);
    sections.push(e);
  });
  const lists = [], mentions = [], pointers = [];
  const listSeen = new Map();
  for (const it of items) {
    const m = it.rest.match(LIST_STATUS_RE);
    const st = m ? statusWord(m[1]) : null;
    const base = { code: it.code, line: it.idx + 1, bytes: [byteAt(it.idx), byteAt(it.idx + 1)] };
    if (seen.has(it.code)) { pointers.push({ ...base, section: seen.get(it.code).line }); continue; }
    if (!st || !st.status) { mentions.push({ ...base, ...(m ? { statusProblem: 'unknown-status-word', statusRaw: m[1] } : {}) }); continue; }
    if (listSeen.has(it.code)) { duplicates.push({ code: it.code, line: it.idx + 1, firstLine: listSeen.get(it.code), form: 'list' }); continue; }
    listSeen.set(it.code, it.idx + 1);
    const pr = it.rest.match(/\b(P[0-3])\b/);
    lists.push({ ...base, status: st.status, ...(st.alias ? { statusAlias: st.alias } : {}), priority: pr ? pr[1] : '' });
  }
  const byStatus = {};
  for (const e of sections) { const k = e.status ?? `null:${e.statusProblem}`; byStatus[k] = (byStatus[k] || 0) + 1; }
  const counts = {
    bytes: total, lines: lines.length, sections: sections.length, distinctSectionIds: seen.size,
    sectionsWithStatus: sections.filter((e) => e.status).length,
    sectionsNoStatusLine: sections.filter((e) => e.statusProblem === 'no-status-line').length,
    sectionsUnknownStatus: sections.filter((e) => e.statusProblem === 'unknown-status-word').length,
    listEntries: lists.length, listMentions: mentions.length, listPointers: pointers.length, clusters: clusters.length,
    duplicates: duplicates.length, byStatus,
  };
  return { sections, lists, mentions, pointers, clusters, duplicates, counts, method: METHOD };
}

/** The one section of a code (first copy), or null. */
export function findSection(read, code) {
  return read.sections.find((e) => e.code === code) ?? null;
}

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
  return pre + tail.slice(0, cut) + ` (${String(note).replace(/\s+/g, ' ').trim()})` + tail.slice(cut);
}

/** The text with the **Status:** word of each entry section set to its record's status. A section without a known word stays. */
export function syncSectionStatus(text, statusOf, options = {}) {
  const lines = text.split('\n');
  for (const sec of readNarrativeRoadmap(text, options).sections) {
    const to = statusOf.get(sec.code);
    if (!to || !sec.status || sec.status === to) continue;
    const inFence = fenceReader();
    const at = lines.findIndex((line, k) => k >= sec.line && k < sec.endLine && !inFence(line) && STATUS_LINE_RE.test(line));
    const swapped = at < 0 ? null : swapStatusWord(lines[at], sec.statusAlias ?? sec.status, to);
    if (swapped !== null) lines[at] = swapped;
    else options.onSkipped?.(sec);
  }
  return lines.join('\n');
}

// 4. Step-2 plan: open entries with no feature folder, largest first -----------------------------------------------------
/** Folder names under the features dir: {folders:Set, withJson:Set}. A missing dir is empty sets. */
export function featureFolders(featuresDir) {
  const folders = new Set(), withJson = new Set();
  if (!featuresDir || !existsSync(featuresDir)) return { folders, withJson };
  for (const name of readdirSync(featuresDir)) {
    const p = join(featuresDir, name);
    try { if (!statSync(p).isDirectory()) continue; } catch { continue; }
    folders.add(name);
    if (existsSync(join(p, 'feature.json'))) withJson.add(name);
  }
  return { folders, withJson };
}

/** The dry-run plan for step 2 (open orphans first). Pure apart from listing the features dir. */
export function orphanPlan(read, featuresDir) {
  const { folders, withJson } = featureFolders(featuresDir);
  const first = new Map();
  for (const e of read.sections) if (!first.has(e.code)) first.set(e.code, { code: e.code, form: 'section', line: e.line, status: e.status, title: e.title, size: e.bytes[1] - e.bytes[0] });
  for (const e of read.lists) if (!first.has(e.code)) first.set(e.code, { code: e.code, form: 'list', line: e.line, status: e.status, title: '', size: e.bytes[1] - e.bytes[0] });
  const all = [...first.values()];
  const open = all.filter((e) => OPEN_STATUSES.has(e.status));
  const orphans = open.filter((e) => !folders.has(e.code)).sort((a, b) => b.size - a.size || a.line - b.line);
  const closedOrphans = all.filter((e) => e.status && !OPEN_STATUSES.has(e.status) && !folders.has(e.code));
  return {
    orphans,
    counts: {
      entries: all.length, open: open.length, openWithFolder: open.length - orphans.length,
      openWithFeatureJson: open.filter((e) => withJson.has(e.code)).length,
      openOrphans: orphans.length, openOrphanBytes: orphans.reduce((s, e) => s + e.size, 0),
      openOrphanSections: orphans.filter((e) => e.form === 'section').length,
      openOrphanLists: orphans.filter((e) => e.form === 'list').length,
      closedOrphans: closedOrphans.length, noStatus: read.sections.filter((e) => !e.status).length,
      featureFolders: folders.size, featureJsonFiles: withJson.size,
    },
    method: METHOD.orphans,
  };
}

/** Plain-text summary lines (counts with their method). */
export function readSummaryLines(read, plan = null) {
  const c = read.counts;
  const L = [
    `roadmap: ${c.bytes} bytes, ${c.lines} lines`,
    `sections: ${c.sections} (${c.distinctSectionIds} distinct ids; ${c.sectionsWithStatus} with a status word, ${c.sectionsNoStatusLine} no status line, ${c.sectionsUnknownStatus} unknown status word) [method: ${METHOD.sections}; status: ${METHOD.status}]`,
    `sections by status: ${Object.entries(c.byStatus).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `list entries: ${c.listEntries} with a status word, ${c.listMentions} mentions, ${c.listPointers} pointers to a section [method: ${METHOD.lists}]`,
    `cluster headings: ${c.clusters} [method: ${METHOD.clusters}]`,
    `duplicates: ${c.duplicates}`,
  ];
  if (plan) {
    const p = plan.counts;
    L.push(`step-2 plan: ${p.openOrphans} open orphans (${p.openOrphanSections} sections, ${p.openOrphanLists} list entries, ${p.openOrphanBytes} bytes) of ${p.open} open entries; ${p.openWithFolder} open have a folder (${p.openWithFeatureJson} with feature.json); ${p.closedOrphans} closed entries have no folder; folders ${p.featureFolders}, feature.json ${p.featureJsonFiles} [method: ${plan.method}]`);
  }
  return L;
}
