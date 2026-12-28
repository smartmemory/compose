/**
 * roadmap-records-build.js — the one producer of roadmap records from the text roadmap (COMP-ROADMAP-RECORDS-LOADER-1).
 *
 * Moved out of scripts/roadmap-test-slice-build.mjs (COMP-ROADMAP-TEST-SLICE-1) so the test-slice script and the live
 * loader (lib/roadmap-live-records.js) build records the same way. Pure on its inputs except the task step, which reads
 * the unit folders and lane stamp files under the workspace. Writes nothing; validation is the caller's (the records
 * loader lib/roadmap-records.js runs on every file read).
 *
 * Entries (relaxed section parse plus list items):
 *   - section: `##`/`###` heading whose first token is an id, with a status line (`**Status:**`, `**Status (x):**`) or a
 *     backticked status word on the heading;
 *   - list: a numbered or bulleted item (`1.`, `3c.`, `0⭐⭐.`, `16a-i.`, `-`, `*`) whose first bold token is an id
 *     followed by a backticked status word; no status word = a mention; an id that has a section entry = a pointer.
 * Blocks: the rows of the work-map table; a feature goes to a block by, in order, its own `**Block:**` field, the
 *   assignment overlay (when given), then the block rules file: `_not_sure` ids stay out, `roadmap_ids`, the longest
 *   `roadmap` prefix, `roadmap_sections` (prefix of the nearest `## ` heading); a tie is a conflict; else block U.
 * Nothing is dropped silently: duplicates and unreadable entries are returned in `not_parsed` with line and reason.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseRoadmapSections, splitIdHeading, readField, STATUS_ALIASES, KNOWN_SECTION_STATUSES } from './roadmap-sections.js';
import { readDocumentOr } from './key-files.js';
import { mergeItemTables } from './roadmap-reader/table.js';

// 1. Constants ----------------------------------------------------------------------------------------------------------
export const DEFAULT_PATHS = {
  workMap: 'ops/status/work-map.md',
  blockRules: 'ops/status/work-map.blocks.json',
  units: 'ops/units',
  queues: 'ops/queues',
};
export const UNPLACED = 'U';
// Follow-on unit folders of one task: <ID>-LAND, <ID>-LAND2, <ID>-FIX-R1, <ID>-R2 ...
const FOLLOW_ON_RE = /^(?:LAND\d*|FIX(?:-R\d+)?\d*|R\d+)(?:-(?:LAND\d*|FIX(?:-R\d+)?\d*|R\d+))*$/;
const PRIORITY_RE = /^`?(P[0-3]|HIGH|MEDIUM|LOW)\b/;
// fix r1 MEDIUM 6: the same id grammar as a feature id (lib/roadmap-sections.js ROADMAP_ID_RE): dots allowed inside, a
// sentence-ending dot is not part of the id.
const CODE_TOKEN_RE = /\b[A-Z][A-Z0-9.]*(?:-[A-Z0-9][A-Z0-9.]*)+/g;
const codeTokens = (s) => (s.match(CODE_TOKEN_RE) ?? []).map((c) => c.replace(/\.+$/, ''));
const LIST_ITEM_RE = /^\s*(?:[0-9][0-9A-Za-z⭐-]*\.|[-*])\s+(?:~~)?\*\*`?([A-Z][A-Z0-9.-]*-[A-Z0-9.-]*[A-Z0-9])`?\*\*(?:~~)?\s*(.*)$/;
const SUFFIX_ITEM_RE = /^\s*(?:[0-9][0-9A-Za-z⭐-]*\.|[-*])\s+(?:~~)?\*\*`?([A-Z][A-Z0-9.-]*-[A-Z0-9.-]*[0-9](?:[a-z]+|(?:-[a-z][a-z0-9]*)+))`?\*\*(?:~~)?\s*(.*)$/;
const HEADING_RE = /^(#{2,3})\s+(.+?)\s*$/;
const FENCE_RE = /^\s*```/;
// Work-map state words -> roadmap status words (default by the COMP-ROADMAP-TEST-SLICE-1 author, not owner-set).
const BLOCK_STATUS = [[/^(ACTIVE|ROADMAP ONLY|IN BUILD|LIVE)/i, 'IN_PROGRESS'], [/^(HELD|PARKED|no plan)/i, 'PARKED'], [/./, 'PLANNED']];
// Verdict state words -> roadmap status words for a task (same default marking).
const TASK_STATUS = [[/^(LANDED|DONE|DEPLOYED|COMPLETE|FILED|WWW-DEPLOY|PUBLISHED)\b/, 'COMPLETE'], [/^(NOT-READY|BLOCKED|REFUSED|FAIL)/, 'BLOCKED'], [/^SUPERSEDED\b/, 'SUPERSEDED']];

// 2. Text helpers -------------------------------------------------------------------------------------------------------
export const day = (epochSec) => new Date(epochSec * 1000).toISOString().slice(0, 10);
const clean = (s) => s.replace(/\*\*/g, '').replace(/~~/g, '').replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
export function cap(s, n = 200) {
  const t = clean(s);
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…';
}
function firstSentence(s) {
  const t = clean(s);
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  return m ? m[1] : t;
}

/** Headings (with the nearest `## ` text above) and list items, outside code fences. */
export function scanLines(text, allowSuffix = false) {
  const lines = text.split('\n');
  const heads = [], items = [];
  let fence = false, section = '';
  lines.forEach((line, idx) => {
    if (FENCE_RE.test(line)) { fence = !fence; return; }
    if (fence) return;
    if (line.startsWith('## ')) section = line.slice(3).trim();
    const h = line.match(HEADING_RE);
    if (h) { heads.push({ line: idx + 1, level: h[1].length, text: h[2], section }); return; }
    const m = line.match(LIST_ITEM_RE) ?? (allowSuffix && line.match(SUFFIX_ITEM_RE));
    if (m) items.push({ line: idx + 1, code: m[1], rest: m[2], section });
  });
  return { lines, heads, items };
}

/** Ids and heading texts of a roadmap text (both entry forms), for a baseline comparison. */
export function idSet(text) {
  const { heads, items } = scanLines(text);
  const ids = new Set(), headTexts = new Set();
  for (const h of heads) { headTexts.add(h.text); const id = splitIdHeading(h.text, { relaxed: true }); if (id) ids.add(id.code); }
  for (const it of items) ids.add(it.code);
  return { ids, headTexts };
}

/** The list item's status: `{status}` known, `{unknown}` an all-caps word that is no status, `{}` a mention. */
function listStatus(rest) {
  const m = rest.match(/^`([A-Za-z_]+)`/);
  if (!m) return { none: true };
  const s = m[1].toUpperCase();
  if (KNOWN_SECTION_STATUSES.has(s)) return { status: STATUS_ALIASES[s] ?? s, alias: STATUS_ALIASES[s] ? s : null };
  return m[1] === s && s.length >= 4 ? { unknown: s } : {};
}

// Only read metadata before the prose. A dash inside the title is content.
function listFields(rest) {
  let text = clean(rest.replace(/^\x60[A-Za-z_]+\x60\s*/, ''));
  let priority = null;
  // Dated annotations may themselves contain dashes or nested parentheses.
  if (text.startsWith('(')) {
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      if (text[i] === ')' && --depth === 0) {
        text = text.slice(i + 1).trim();
        break;
      }
    }
  }
  if (text.startsWith('·')) {
    const parts = text.slice(1).trim().split(/\s+·\s+/);
    const dash = text.match(/\s[—–]\s/);
    const kind = parts.findIndex(p => /^(?:bug|fix|feature|task|infra|test|security|chore|enhancement|docs)$/i.test(p));
    const body = PRIORITY_RE.test(parts[0]) && parts.length >= 4 && /\(.*\)/.test(parts[1])
      ? parts.slice(3).join(' · ')
      : kind >= 0 && kind < parts.length - 1 ? parts.slice(kind + 1).join(' · ') : null;
    const split = body ? text.length - body.length : dash?.index;
    const meta = split != null ? text.slice(0, split) : text;
    priority = meta.split('·').map(p => p.trim().match(PRIORITY_RE)?.[1]).find(Boolean) ?? null;
    text = split != null ? text.slice(split).trim() : parts.join(' · ');
  }
  text = text.replace(/^[.—–-]\s+/, '')
    .replace(/^by [A-Z][A-Z0-9.-]+(?: \(.*?\))? [—–] /, '')
    .replace(/^(?:security · )?(?:post-)?\d+(?:\.\d+)+ [—–] /, '')
    .replace(/^\d+(?:\.\d+)+(?:\.x)?(?: [^()]*?)?\s[—–]\s/, '')
    .replace(/^\d+(?:\.\d+)+(?:\.x)?[^()]*\(.*?\):\s+/, '');
  text = text.replace(/^(?:HIGH|LOW|MEDIUM) → (HIGH|LOW|MEDIUM) impact, [^.]+\.\s*/, '$1. ')
    .replace(/^CRITICAL(?: \([^)]*\))?\.\s+/, 'P0. ');
  const pr = text.match(PRIORITY_RE);
  if (pr) {
    priority ??= pr[1];
    text = text.slice(pr[0].length).trim()
      .replace(/^\([^)]*\)\s*/, '').replace(/^, .*?\.(?=\s|$)/, '')
      .replace(/^[·.\s:—–-]+/, '');
  }
  return { title: cap(firstSentence(text)), priority };
}

// 3. Readers for the ops side -------------------------------------------------------------------------------------------
/** The work-map block table rows `{id, title, state, line}` and the block rules file. Missing files = empty, one WARNING. */
export function readBlocks(root, paths = DEFAULT_PATHS, warn = console.warn) {
  let spec = {};
  const rulesPath = join(root, paths.blockRules);
  if (existsSync(rulesPath)) spec = JSON.parse(readFileSync(rulesPath, 'utf8'));
  else warn(`WARNING roadmap records: no block rules at ${rulesPath}; every feature is placed in block ${UNPLACED}`);
  const rows = [];
  const mapPath = join(root, paths.workMap);
  if (!existsSync(mapPath)) { warn(`WARNING roadmap records: no work map at ${mapPath}; only block ${UNPLACED} is shown`); return { spec, rows }; }
  readFileSync(mapPath, 'utf8').split('\n').forEach((ln, idx) => {
    if (!ln.startsWith('|')) return;
    const c = ln.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    if (c.length < 5 || c[0] === '#' || /^[-: ]+$/.test(c[0])) return;
    rows.push({ id: c[0], title: c[1], state: c[2], line: idx + 1 });
  });
  return { spec, rows };
}

function readStampRows(dir, warn) {
  const byId = new Map();
  if (!existsSync(dir)) { warn(`WARNING roadmap records: no stamp folder ${dir}; tasks carry no stamps`); return byId; }
  for (const f of readdirSync(dir).filter((n) => n.endsWith('-units.json'))) {
    let d;
    try { d = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch (e) { warn(`WARNING stamp file ${f} unreadable: ${e.message}`); continue; }
    // Shapes in use: { units: { <id>: row } } (current), { units: [row] }, [row].
    const holder = Array.isArray(d) ? d : (d?.units ?? d?.rows ?? null);
    let rows = Array.isArray(holder) ? holder : null;
    if (!rows && holder && typeof holder === 'object') rows = Object.entries(holder).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([k, v]) => ({ id: v.id ?? k, ...v }));
    if (!rows) { warn(`WARNING stamp file ${f}: no units rows read`); continue; }
    for (const r of rows) {
      if (!r || typeof r !== 'object' || !r.id) continue;
      if (!byId.has(r.id)) byId.set(r.id, []);
      byId.get(r.id).push(r);
    }
  }
  return byId;
}

function lastVerdict(folder) {
  let best = null;
  for (const f of readdirSync(folder)) {
    if (!f.startsWith('report') || !f.endsWith('.md')) continue;
    const p = join(folder, f);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (!st.isFile()) continue;
    if (!best || st.mtimeMs > best.mtime) best = { path: p, mtime: st.mtimeMs };
  }
  if (!best) return null;
  let v = null;
  for (const ln of readDocumentOr(best.path, '').split('\n')) if (ln.startsWith('VERDICT:')) v = ln;
  return v ? { line: v, mtime: best.mtime } : { line: null, mtime: best.mtime };
}

function verdictState(line) {
  const words = [];
  for (const w of line.replace(/^VERDICT:\s*/, '').split(/\s+/)) {
    if (/^[A-Z][A-Z0-9_-]*$/.test(w)) words.push(w); else break;
  }
  return words.join(' ').slice(0, 80) || null;
}

function folderMtime(p) {
  let best = statSync(p).mtimeMs;
  for (const f of readdirSync(p)) { try { best = Math.max(best, statSync(join(p, f)).mtimeMs); } catch { /* dangling link */ } }
  return best;
}

// 4. Steps --------------------------------------------------------------------------------------------------------------
// Read only the declared field. Exclude file paths, struck links, explicit
// independence and notes about what a dependency itself absorbed or gates.
function explicitDependencies(field) {
  if (/^\s*[\x60*_]*none\b/i.test(field)) return [];
  const text = field.split(/·\s*(?:Plan|Design|Report|Blueprint):/i)[0]
    .replace(/\]\([^)]*\)/g, ']').replace(/[\x60][^\x60\n]*[/(][^\x60\n]*[\x60]/g, '')
    .replace(/~~[^~]*~~/g, '').replace(/\((?:[^()]*;\s*)?(?:absorbed|gates)\s+[^()]*\)/gi, '');
  const ids = text.match(/(?<![\w/:-])(?:[a-zA-Z0-9][\w.-]*:)?[A-Z][A-Z0-9.]*(?:-[A-Z0-9][A-Z0-9.]*)+(?:(?:[a-z]+|(?<=\d)(?:-[a-z][a-z0-9]*)+)(?=\b))?(?![\w/-])/g);
  return ids?.map(c => c.replace(/\.+$/, '')) ?? [];
}

/** Features of both forms, plus `not_parsed` (rejects and duplicates) and `fixes` (group headings). */
export function readFeatures(text, { roadmapFile, times, inSlice, knownDep, explicitEdges = false, mixedTables }) {
  const { lines, heads, items } = scanLines(text, explicitEdges);
  const parsed = parseRoadmapSections(text, { warn: () => {}, relaxed: true, allowSuffix: explicitEdges });
  const nextHeadAfter = (line) => (heads.find((h) => h.line > line)?.line ?? lines.length + 1);
  const rangeTime = (a, b) => { let t = 0; for (let k = a; k < b; k++) t = Math.max(t, times[k] ?? 0); return t; };
  const sectionOf = new Map(heads.map((h) => [h.line, h.section]));
  const sectionCodes = new Map(parsed.entries.map((e) => [e.code, e]));
  const allIds = new Set([...sectionCodes.keys(), ...items.map((it) => it.code)]);
  const features = [], fixes = [], notParsed = [];
  const notes = { alias: {}, titleFromBody: 0, dependsDropped: 0, listPointers: 0, groupHeadings: 0 };

  // 4a. Section entries
  for (const e of parsed.entries) {
    if (!inSlice(e.code)) continue;
    const end = nextHeadAfter(e.line);
    const body = lines.slice(e.line, end - 1).join('\n');
    let title = cap(e.description.replace(/\s*`[A-Za-z_]+`\s*$/, ''));
    if (!title) {
      const prose = lines.slice(e.line, end - 1).find((l) => l.trim() && !/^\*\*[A-Za-z][^*]{0,40}:\*\*/.test(l.trim()));
      title = prose ? cap(firstSentence(prose)) : e.code;
      notes.titleFromBody++;
    }
    const pr = readField(body, 'Priority').match(PRIORITY_RE);
    // A document URL in the same line is not a dependency. Keep suffixes intact rather
    // than turning e.g. SHIP-1a into a self-edge to SHIP-1. Preserve genuine cycles.
    const field = readField(body, 'Depends On');
    const tokens = explicitEdges
      ? explicitDependencies(field)
      : codeTokens(field).filter(c => c !== e.code);
    const dep = [...new Set(tokens)];
    const known = dep.filter((c) => allIds.has(c) || knownDep(c));
    notes.dependsDropped += dep.length - known.length;
    features.push({ id: e.code, level: 'feature', title, status: e.status, parent: null, priority: pr ? pr[1] : null, depends_on: known,
      ...(explicitEdges && field ? { dependencySource: 'roadmap' } : {}),
      source: { file: roadmapFile, line: e.line }, last_changed: day(rangeTime(e.line, end)), _form: 'section', _section: sectionOf.get(e.line) ?? '',
      _blockField: (readField(body, 'Block').match(/^`?([0-9]+|[A-Z])\b/) ?? [])[1] ?? null });
  }

  // 4b. Section rejects: duplicates and unreadable headings are listed; an id heading grouping list entries is a group
  for (const r of parsed.rejects) {
    const id = splitIdHeading(r.heading, { relaxed: true, allowSuffix: explicitEdges })?.code ?? null;
    if (!inSlice(id, r.heading)) continue;
    const end = nextHeadAfter(r.line);
    if (r.reason === 'no-status-line' && items.some((it) => it.line > r.line && it.line < end)) {
      notes.groupHeadings++;
      fixes.push({ id, line: r.line, kind: 'group-heading-looks-like-id', text: `heading "${cap(r.heading, 60)}" has no status line; it groups list entries`, fix: 'read as a group heading, not a feature; its list entries are features' });
      continue;
    }
    notParsed.push({ id, line: r.line, reason: r.reason, text: cap(r.detail ? `${r.heading} (${r.detail})` : r.heading, 120) });
  }

  // 4c. List entries
  const seenList = new Map();
  for (const it of items) {
    if (!inSlice(it.code)) continue;
    const st = listStatus(it.rest);
    if (st.none) {
      if (explicitEdges && !sectionCodes.has(it.code) && /~~\*\*/.test(lines[it.line - 1]) &&
          /^[—–-]?\s*(?:COMPLETE|SUPERSEDED|KILLED|DONE|PARKED)\b/.test(clean(it.rest)))
        notParsed.push({ id: it.code, line: it.line, reason: 'unquoted-status', text: cap(it.rest) });
      continue;
    }
    if (sectionCodes.has(it.code)) { notes.listPointers++; continue; }
    if (seenList.has(it.code)) {
      notParsed.push({ id: it.code, line: it.line, reason: 'duplicate-id', text: `second list copy of ${it.code} (first at line ${seenList.get(it.code)})` });
      continue;
    }
    if (st.unknown) { notParsed.push({ id: it.code, line: it.line, reason: 'unknown-status', text: st.unknown }); continue; }
    if (!st.status) continue; // a lowercase or short backticked word is a mention
    if (st.alias) notes.alias[st.alias] = (notes.alias[st.alias] ?? 0) + 1;
    seenList.set(it.code, it.line);
    const { title, priority } = listFields(it.rest);
    features.push({ id: it.code, level: 'feature', title: title || it.code, status: st.status, parent: null, priority, depends_on: [],
      source: { file: roadmapFile, line: it.line }, last_changed: day(times[it.line] ?? 0), _form: 'list', _section: it.section });
  }
  const tableLines = mergeItemTables(text, roadmapFile, features, notParsed, {
    dateAt: line => day(times[line] ?? 0), titleOf: cap, mode: mixedTables,
  });
  notParsed.sort((a, b) => a.line - b.line);
  return { features, fixes, notParsed, notes, tableLines };
}

/** `(block, rule)` from the block rules file (work_map.py entry_block semantics), or `(null, why)`. */
export function ruleBlock(id, section, spec) {
  const blocks = Object.entries(spec).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object');
  if ((spec._not_sure?.ids ?? []).includes(id)) return [null, 'not-sure'];
  const ids = blocks.filter(([, s]) => (s.roadmap_ids ?? []).includes(id)).map(([b]) => b);
  if (ids.length) return ids.length === 1 ? [ids[0], 'assigned'] : [null, `conflict id ${ids.join(',')}`];
  let best = 0, hits = new Set();
  for (const [b, s] of blocks) for (const p of s.roadmap ?? []) {
    if (!id.startsWith(p) || p.length < best) continue;
    if (p.length > best) { hits = new Set(); best = p.length; }
    hits.add(b);
  }
  if (hits.size) return hits.size === 1 ? [[...hits][0], 'prefix'] : [null, `conflict prefix ${[...hits].sort().join(',')}`];
  const secs = [...new Set(blocks.filter(([, s]) => (s.roadmap_sections ?? []).some((p) => section.startsWith(p))).map(([b]) => b))];
  if (secs.length) return secs.length === 1 ? [secs[0], 'prefix'] : [null, `conflict section ${secs.sort().join(',')}`];
  return [null, null];
}

function placeFeatures(features, { spec, rows, overlay, warn }) {
  const knownBlocks = new Set(rows.map((r) => r.id));
  const conflicts = [];
  for (const f of features) {
    const text = f._blockField && knownBlocks.has(f._blockField) ? f._blockField : null;
    const assigned = overlay?.blocks?.[f.id]?.block;
    const [rule, how] = ruleBlock(f.id, f._section ?? '', spec);
    if (text) { f.parent = text; f.placed_by = 'text'; }
    else if (assigned && knownBlocks.has(assigned)) { f.parent = assigned; f.placed_by = 'assigned'; }
    else if (rule && knownBlocks.has(rule)) { f.parent = rule; f.placed_by = how; }
    else { f.parent = UNPLACED; f.placed_by = 'unplaced'; if (how?.startsWith('conflict')) conflicts.push(`${f.id} (${how})`); }
    if (assigned && !knownBlocks.has(assigned)) warn(`WARNING roadmap records: ${f.id} assigned to unknown block ${assigned}; ignored`);
    if (rule && !knownBlocks.has(rule)) warn(`WARNING roadmap records: ${f.id} ruled to block ${rule}, which has no work-map row; placed in ${UNPLACED}`);
    delete f._blockField; delete f._section;
  }
  if (conflicts.length) warn(`WARNING roadmap records: ${conflicts.length} entries tie between blocks and stay in ${UNPLACED}: ${conflicts.slice(0, 5).join('; ')}`);
  return conflicts;
}

function buildBlocks(rows, features, { keep, workMapFile, rulesFile, mapTimes, rulesTime }) {
  const used = new Set(features.map((f) => f.parent));
  const blocks = rows.filter((r) => keep(r.id, used)).map((row) => ({ id: row.id, level: 'block', title: cap(row.title) || row.id,
    status: BLOCK_STATUS.find(([re]) => re.test(row.state))[1], parent: null, priority: null, depends_on: [],
    source: { file: workMapFile, line: row.line }, last_changed: day(mapTimes[row.line] ?? 0) }));
  if (used.has(UNPLACED)) {
    blocks.push({ id: UNPLACED, level: 'block', title: 'Not placed: no work-map block fits', status: 'PLANNED', parent: null, priority: null, depends_on: [],
      source: { file: rulesFile, line: null }, last_changed: day(rulesTime) });
  }
  return blocks;
}

/** Tasks: a feature's unit folders are <ID> and <ID>-<follow-on>; stamp rows whose feature names the code add theirs. */
function buildTasks(features, { root, paths, warn }) {
  const unitsDir = join(root, paths.units);
  if (!existsSync(unitsDir)) { warn(`WARNING roadmap records: no unit folders at ${unitsDir}; no tasks`); return []; }
  const folders = new Set(readdirSync(unitsDir).filter((n) => { try { return statSync(join(unitsDir, n)).isDirectory(); } catch { return false; } }));
  const stamps = readStampRows(join(root, paths.queues), warn);
  const byFeatureStamp = new Map();
  for (const [uid, rs] of stamps) for (const r of rs) for (const c of String(r.feature ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!byFeatureStamp.has(c)) byFeatureStamp.set(c, new Set());
    byFeatureStamp.get(c).add(uid);
  }
  const featureIds = new Set(features.map((f) => f.id));
  // folder name -> follow-on folders, built once (the base is the longest prefix ending before a follow-on tail)
  const followOf = new Map();
  for (const n of folders) {
    const parts = n.split('-');
    for (let i = 1; i < parts.length; i++) {
      const b = parts.slice(0, i).join('-');
      if (FOLLOW_ON_RE.test(parts.slice(i).join('-')) && !featureIds.has(n)) { if (!followOf.has(b)) followOf.set(b, []); followOf.get(b).push(n); }
    }
  }
  const followOns = (b) => followOf.get(b) ?? [];
  const tasks = [];
  const taskOf = new Map();
  for (const f of features) {
    const bases = new Set();
    if (folders.has(f.id) || followOns(f.id).length) bases.add(f.id);
    for (const uid of byFeatureStamp.get(f.id) ?? []) if (folders.has(uid) && uid !== f.id) bases.add(uid);
    for (const b of bases) {
      if (taskOf.has(b)) continue; // one task, one feature: first claim wins
      const units = [...(folders.has(b) ? [b] : []), ...[...followOns(b)].sort()];
      if (!units.length) continue;
      let v = null;
      for (const u of units) { const lv = lastVerdict(join(unitsDir, u)); if (lv?.line && (!v || lv.mtime > v.mtime)) v = lv; }
      const state = v ? verdictState(v.line) : null;
      const rows = units.flatMap((u) => stamps.get(u) ?? []);
      const pick = (k, fn) => { const ds = rows.map((r) => r[k]).filter((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x)).map((x) => x.slice(0, 10)).sort(); return ds.length ? fn(ds) : null; };
      const briefPath = join(unitsDir, units[0], 'brief.md');
      const briefHead = existsSync(briefPath) ? readDocumentOr(briefPath, '').split('\n').find((l) => /^#\s/.test(l)) : null;
      tasks.push({ id: b, level: 'task', title: cap(briefHead ? briefHead.replace(/^#\s+/, '') : b) || b, parent: f.id,
        status: state ? (TASK_STATUS.find(([re]) => re.test(state))?.[1] ?? 'IN_PROGRESS') : 'IN_PROGRESS',
        priority: null, depends_on: [], units, verdict: state,
        stamps: { filed: pick('filed_at', (d) => d[0]), dispatched: pick('dispatched_at', (d) => d[0]), landed: pick('landed_at', (d) => d[d.length - 1]) },
        source: { file: `${paths.units}/${units[0]}`, line: null },
        last_changed: new Date(Math.max(...units.map((u) => folderMtime(join(unitsDir, u))))).toISOString().slice(0, 10) });
      taskOf.set(b, f.id);
    }
  }
  return tasks;
}

// 5. Public API ---------------------------------------------------------------------------------------------------------
/**
 * Build records from a roadmap text.
 * @param {object} o
 * @param {string} o.text ROADMAP.md content
 * @param {string} o.root workspace folder the side files and `source.file` paths are relative to
 * @param {string} o.roadmapFile workspace-relative path of the roadmap (written into `source.file`)
 * @param {number[]} [o.times] line (1-based) -> epoch seconds last changed; missing = `o.fallbackTime`
 * @param {number[]} [o.mapTimes] same for the work map
 * @param {number} [o.rulesTime] epoch seconds the block rules last changed
 * @param {(id: string|null, heading?: string) => boolean} [o.inSlice] keep an entry (default: every entry)
 * @param {(blockId: string, used: Set<string>) => boolean} [o.keepBlock] keep a block row (default: every row)
 * @param {object} [o.overlay] block-assignment overlay `{blocks: {<id>: {block}}}`
 * @returns {{records: object[], not_parsed: object[], hand_fixes: object[], counts: object, conflicts: string[]}}
 */
export function buildRoadmapRecords(o) {
  const warn = o.warn ?? console.warn;
  const paths = { ...DEFAULT_PATHS, ...(o.paths ?? {}) };
  const fb = o.fallbackTime ?? 0;
  const times = new Proxy(o.times ?? [], { get: (t, k) => (k in t && t[k] != null ? t[k] : (/^\d+$/.test(String(k)) ? fb : t[k])) });
  const { features, fixes, notParsed, notes, tableLines } = readFeatures(o.text, { roadmapFile: o.roadmapFile, times, inSlice: o.inSlice ?? (() => true), knownDep: o.knownDep ?? (() => false), explicitEdges: o.explicitEdges, mixedTables: o.mixedTables });
  const { spec, rows } = readBlocks(o.root, paths, warn);
  const conflicts = placeFeatures(features, { spec, rows, overlay: o.overlay ?? null, warn });
  const blocks = buildBlocks(rows, features, { keep: o.keepBlock ?? (() => true), workMapFile: paths.workMap, rulesFile: paths.blockRules,
    mapTimes: o.mapTimes ?? [], rulesTime: o.rulesTime ?? fb });
  const tasks = buildTasks(features, { root: o.root, paths, warn });
  const forms = { section: features.filter((f) => f._form === 'section').length, list: features.filter((f) => f._form === 'list').length };
  if (tableLines.size) forms.table = features.filter(f => f._form === 'table').length;
  for (const f of features) delete f._form;
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  features.sort((a, b) => order.get(a.parent) - order.get(b.parent) || a.source.line - b.source.line);
  const countBy = (xs, k) => xs.reduce((m, x) => ({ ...m, [k(x)]: (m[k(x)] ?? 0) + 1 }), {});
  const counts = { blocks: blocks.length, features: features.length, tasks: tasks.length, unit_folders: tasks.reduce((n, t) => n + t.units.length, 0),
    not_parsed: notParsed.length, not_parsed_by_reason: countBy(notParsed, (r) => r.reason), hand_fixes: fixes.length,
    features_by_form: forms, features_by_status: countBy(features, (f) => f.status),
    features_by_block: Object.fromEntries(blocks.map((b) => [b.id, features.filter((f) => f.parent === b.id).length])),
    features_with_tasks: new Set(tasks.map((t) => t.parent)).size, placed_by: countBy(features, (f) => f.placed_by), block_conflicts: conflicts.length, ...notes };
  return { records: [...blocks, ...features, ...tasks], not_parsed: notParsed, hand_fixes: fixes, counts, conflicts, tableLines };
}
