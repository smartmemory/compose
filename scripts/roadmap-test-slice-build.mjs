#!/usr/bin/env node
/**
 * roadmap-test-slice-build.mjs — COMP-ROADMAP-TEST-SLICE-1.
 *
 * Builds the test roadmap (record shape, contracts/roadmap-record.schema.json)
 * from the latest slice of the SmartMemory text roadmap. Read-only on every
 * input: ROADMAP.md is read from a pinned docs commit with `git show`, the
 * work map, lane stamp files and unit folders are read in place. Writes only
 * the fixture file given by --out.
 *
 * Slice rule: every entry whose id starts with a roadmap prefix of work-map
 * blocks 1, 2, 3 (status/work-map.blocks.json), plus every entry whose id (or,
 * for an entry with no id, heading text) is not in ROADMAP.md as it stood on
 * the last docs commit before --since.
 *
 *   node scripts/roadmap-test-slice-build.mjs --root ~/reg/my/SmartMemory \
 *     --docs-sha e030264e --since 2026-11-15 --out test/fixtures/roadmap-test-slice/roadmap.json
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseRoadmapSections, splitIdHeading, readField, STATUS_ALIASES, KNOWN_SECTION_STATUSES } from '../lib/roadmap-sections.js';
import { validateRecords, checkTree } from '../lib/roadmap-records.js';

// 1. Settings
const SLICE_BLOCKS = ['1', '2', '3'];
const ROADMAP_FILE = 'smart-memory-docs/docs/ROADMAP.md';
const WORK_MAP_FILE = 'smart-memory-ops/status/work-map.md';
const BLOCKS_FILE = 'smart-memory-ops/status/work-map.blocks.json';
const UNPLACED = 'U';
// Block field overlay (COMP-ROADMAP-MAP-READ-1): stands in for a `**Block:**` line on the entry until the text carries one.
const BLOCK_ASSIGNMENT_FILE = 'test/fixtures/roadmap-test-slice/block-assignment.json';
// Follow-on unit folders of one task: <ID>-LAND, <ID>-LAND2, <ID>-FIX-R1, <ID>-R2 ...
const FOLLOW_ON_RE = /^(?:LAND\d*|FIX(?:-R\d+)?\d*|R\d+)(?:-(?:LAND\d*|FIX(?:-R\d+)?\d*|R\d+))*$/;
const PRIORITY_RE = /^`?(P[0-3]|HIGH|MEDIUM|LOW)\b/;
const CODE_TOKEN_RE = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/g;
const LIST_ITEM_RE = /^\s*(?:\d+\.|[-*])\s+\*\*`?([A-Z][A-Z0-9-]*[A-Z0-9])`?\*\*\s*(.*)$/;
const HEADING_RE = /^(#{2,3})\s+(.+?)\s*$/;
const FENCE_RE = /^\s*```/;
// Work-map state words -> roadmap status words (default by the COMP-ROADMAP-TEST-SLICE-1 author, not owner-set).
const BLOCK_STATUS = [[/^(ACTIVE|ROADMAP ONLY|IN BUILD|LIVE)/i, 'IN_PROGRESS'], [/^(HELD|PARKED|no plan)/i, 'PARKED'], [/./, 'PLANNED']];
// Verdict state words -> roadmap status words for a task (same default marking).
const TASK_STATUS = [[/^(LANDED|DONE|DEPLOYED|COMPLETE|FILED|WWW-DEPLOY|PUBLISHED)\b/, 'COMPLETE'], [/^(NOT-READY|BLOCKED|REFUSED|FAIL)/, 'BLOCKED'], [/^SUPERSEDED\b/, 'SUPERSEDED']];

// 2. Hand fixes for entries the text does not convert. Each names what is wrong in the text; the text is not edited.
// kind duplicate-id is resolved by rule (keep the first copy); listed here are only the ones that need a choice.
const HAND_FIXES = {};

// 3. Helpers
function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : dflt;
}
function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout;
}
const day = (epochSec) => new Date(epochSec * 1000).toISOString().slice(0, 10);
const clean = (s) => s.replace(/\*\*/g, '').replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
function cap(s, n = 200) {
  const t = clean(s);
  return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…';
}
function firstSentence(s) {
  const t = clean(s);
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  return m ? m[1] : t;
}

/** line (1-based) -> author time (epoch sec) from `git blame --line-porcelain`. */
function blameTimes(repo, sha, path) {
  const out = git(repo, ['blame', '--line-porcelain', ...(sha ? [sha] : []), '--', path]);
  const times = [null];
  let t = null;
  for (const ln of out.split('\n')) {
    if (ln.startsWith('author-time ')) t = Number(ln.slice(12));
    else if (ln.startsWith('\t')) times.push(t);
  }
  return times;
}

/** Headings and list items outside code fences. */
function scanLines(text) {
  const lines = text.split('\n');
  const heads = [], items = [];
  let fence = false;
  lines.forEach((line, idx) => {
    if (FENCE_RE.test(line)) { fence = !fence; return; }
    if (fence) return;
    const h = line.match(HEADING_RE);
    if (h) { heads.push({ line: idx + 1, level: h[1].length, text: h[2] }); return; }
    const m = line.match(LIST_ITEM_RE);
    if (m) items.push({ line: idx + 1, code: m[1], rest: m[2] });
  });
  return { lines, heads, items };
}

function idSet(text) {
  const { heads, items } = scanLines(text);
  const ids = new Set(), headTexts = new Set();
  for (const h of heads) { headTexts.add(h.text); const id = splitIdHeading(h.text); if (id) ids.add(id.code); }
  for (const it of items) ids.add(it.code);
  return { ids, headTexts };
}

function listStatus(rest) {
  const m = rest.match(/^`([A-Za-z_]+)`/);
  if (!m) return { status: null };
  let s = m[1].toUpperCase();
  if (!KNOWN_SECTION_STATUSES.has(s)) return { status: null, unknown: s };
  return { status: STATUS_ALIASES[s] ?? s, alias: STATUS_ALIASES[s] ? s : null };
}

function listTitle(rest) {
  const afterStatus = rest.replace(/^`[A-Za-z_]+`\s*/, '');
  const i = afterStatus.indexOf(' — ');
  return firstSentence(i >= 0 ? afterStatus.slice(i + 3) : afterStatus.replace(/^[·\s]+/, ''));
}

function listPriority(rest) {
  for (const seg of rest.split(' · ').slice(1)) {
    const m = seg.trim().match(PRIORITY_RE);
    if (m) return m[1];
  }
  return null;
}

// 4. Readers for the ops side
function readBlocks(root) {
  const spec = JSON.parse(readFileSync(join(root, BLOCKS_FILE), 'utf8'));
  const rows = [];
  readFileSync(join(root, WORK_MAP_FILE), 'utf8').split('\n').forEach((ln, idx) => {
    if (!ln.startsWith('|')) return;
    const c = ln.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    if (c.length < 5 || c[0] === '#' || /^[-: ]+$/.test(c[0])) return;
    rows.push({ id: c[0], title: c[1], state: c[2], line: idx + 1 });
  });
  return { spec, rows };
}

function readStampRows(root) {
  const dir = join(root, 'smart-memory-ops/queues');
  const byId = new Map();
  for (const f of readdirSync(dir).filter((n) => n.endsWith('-units.json'))) {
    let d;
    try { d = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch (e) { console.warn(`WARNING stamp file ${f} unreadable: ${e.message}`); continue; }
    // Shapes in use: { units: { <id>: row } } (current), { units: [row] }, [row].
    const holder = Array.isArray(d) ? d : (d?.units ?? d?.rows ?? null);
    let rows = Array.isArray(holder) ? holder : null;
    if (!rows && holder && typeof holder === 'object') rows = Object.entries(holder).filter(([, v]) => v && typeof v === 'object' && !Array.isArray(v)).map(([k, v]) => ({ id: v.id ?? k, ...v }));
    if (!rows) { console.warn(`WARNING stamp file ${f}: no units rows read`); continue; }
    for (const r of rows ?? []) {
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
  for (const ln of readFileSync(best.path, 'utf8').split('\n')) if (ln.startsWith('VERDICT:')) v = ln;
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

// 5. Build
function main() {
  const root = arg('root', join(process.env.HOME, 'reg/my/SmartMemory'));
  const docsRepo = join(root, 'smart-memory-docs');
  const opsRepo = join(root, 'smart-memory-ops');
  const docsSha = git(docsRepo, ['rev-parse', arg('docs-sha', 'HEAD')]).trim();
  const since = arg('since', '2026-11-15');
  const out = arg('out', 'test/fixtures/roadmap-test-slice/roadmap.json');
  const baseSha = git(docsRepo, ['rev-list', '-1', `--before=${since} 00:00`, docsSha, '--', 'docs/ROADMAP.md']).trim();
  const text = git(docsRepo, ['show', `${docsSha}:docs/ROADMAP.md`]);
  const base = idSet(git(docsRepo, ['show', `${baseSha}:docs/ROADMAP.md`]));
  const times = blameTimes(docsRepo, docsSha, 'docs/ROADMAP.md');
  const { lines, heads, items } = scanLines(text);
  const parsed = parseRoadmapSections(text, { warn: () => {} });
  const { spec, rows: blockRows } = readBlocks(root);

  const prefixes = SLICE_BLOCKS.flatMap((b) => spec[b]?.roadmap ?? []);
  const inSlice = (code, headText) => (code ? (prefixes.some((p) => code.startsWith(p)) || !base.ids.has(code)) : !base.headTexts.has(headText));
  const nextHeadAfter = (line) => (heads.find((h) => h.line > line)?.line ?? lines.length + 1);
  const rangeTime = (a, b) => { let t = 0; for (let k = a; k < b; k++) t = Math.max(t, times[k] ?? 0); return t; };

  const sectionCodes = new Map(parsed.entries.map((e) => [e.code, e]));
  const entryHeadLines = new Set(parsed.entries.map((e) => e.line));
  const features = [], fixes = [], rejects = [], notes = { alias: {}, titleFromBody: 0, dependsDropped: 0, listInsideEntry: 0, listInGroup: 0, listPointers: 0 };

  // 5a. Section entries
  for (const e of parsed.entries) {
    if (!inSlice(e.code)) continue;
    const end = nextHeadAfter(e.line);
    const body = lines.slice(e.line, end - 1).join('\n');
    let title = cap(e.description);
    if (!title) {
      const prose = lines.slice(e.line, end - 1).find((l) => l.trim() && !/^\*\*[A-Za-z][^*]{0,40}:\*\*/.test(l.trim()));
      title = prose ? cap(firstSentence(prose)) : e.code;
      notes.titleFromBody++;
    }
    const pr = readField(body, 'Priority').match(PRIORITY_RE);
    const dep = [...new Set((readField(body, 'Depends On').match(CODE_TOKEN_RE) ?? []))].filter((c) => c !== e.code);
    const known = dep.filter((c) => sectionCodes.has(c) || base.ids.has(c) || items.some((it) => it.code === c));
    notes.dependsDropped += dep.length - known.length;
    const raw = body.match(/^\*\*Status:\*\*\s*`?([A-Za-z_]+)/m)?.[1]?.toUpperCase();
    if (raw && STATUS_ALIASES[raw]) notes.alias[raw] = (notes.alias[raw] ?? 0) + 1;
    features.push({ id: e.code, level: 'feature', title, status: e.status, parent: null, priority: pr ? pr[1] : null, depends_on: known,
      source: { file: ROADMAP_FILE, line: e.line }, last_changed: day(rangeTime(e.line, end)), _form: 'section',
      _blockField: (readField(body, 'Block').match(/^`?([0-9]+|[A-Z])\b/) ?? [])[1] ?? null });
  }

  // 5b. Section rejects in the slice
  const groupHeads = new Set();
  for (const r of parsed.rejects) {
    const id = splitIdHeading(r.heading)?.code ?? null;
    if (!inSlice(id, r.heading)) continue;
    if (r.reason === 'duplicate-id') {
      const firstStatus = sectionCodes.get(id)?.status;
      const raw = lines.slice(r.line, nextHeadAfter(r.line) - 1).join('\n').match(/^\*\*Status:\*\*\s*`?([A-Za-z_]+)/m)?.[1]?.toUpperCase();
      const thisStatus = raw ? (STATUS_ALIASES[raw] ?? raw) : '?';
      const differs = firstStatus !== thisStatus ? `; status differs: first copy ${firstStatus}, this copy ${thisStatus}` : '';
      fixes.push({ id, line: r.line, kind: 'duplicate-id', text: `second copy of ${id} (${r.detail})${differs}`, fix: 'kept the first copy, dropped this one' });
      continue;
    }
    const end = nextHeadAfter(r.line);
    const childItems = items.filter((it) => it.line > r.line && it.line < end);
    if (r.reason === 'no-status-line' && childItems.length) {
      groupHeads.add(r.line);
      fixes.push({ id, line: r.line, kind: 'group-heading-looks-like-id', text: `heading "${cap(r.heading, 60)}" has no status line; it groups ${childItems.length} list entries`, fix: 'read as a group heading, not a feature; its list entries are features' });
      continue;
    }
    if (HAND_FIXES[`${r.line}`]) { const h = HAND_FIXES[`${r.line}`]; fixes.push({ id, line: r.line, kind: r.reason, text: h.text, fix: h.fix }); if (h.record) features.push(h.record); continue; }
    rejects.push({ id, line: r.line, reason: r.reason, heading: cap(r.heading, 90) });
  }

  // 5c. List entries (`1. **ID** \`STATUS\` · P2 · ...`), invisible to the section parser
  const seenList = new Map();
  for (const it of items) {
    if (!inSlice(it.code)) continue;
    const st = listStatus(it.rest);
    if (!st.status && !st.unknown) continue; // a bold id with no status word is a mention, not an entry
    if (sectionCodes.has(it.code)) { notes.listPointers++; continue; }
    const container = [...heads].reverse().find((h) => h.line < it.line);
    if (container && entryHeadLines.has(container.line)) notes.listInsideEntry++; else notes.listInGroup++;
    if (seenList.has(it.code)) {
      fixes.push({ id: it.code, line: it.line, kind: 'duplicate-id', text: `second list copy of ${it.code} (first at line ${seenList.get(it.code)})`, fix: 'kept the first copy, dropped this one' });
      continue;
    }
    if (st.unknown) { rejects.push({ id: it.code, line: it.line, reason: 'unknown-status', heading: st.unknown }); continue; }
    if (st.alias) notes.alias[st.alias] = (notes.alias[st.alias] ?? 0) + 1;
    seenList.set(it.code, it.line);
    features.push({ id: it.code, level: 'feature', title: cap(listTitle(it.rest)) || it.code, status: st.status, parent: null, priority: listPriority(it.rest), depends_on: [],
      source: { file: ROADMAP_FILE, line: it.line }, last_changed: day(times[it.line] ?? 0), _form: 'list' });
  }

  // 5d. Blocks: a feature goes under the block whose roadmap prefix it starts with (longest wins), else U
  const prefixToBlock = Object.entries(spec).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object')
    .flatMap(([k, v]) => (v.roadmap ?? []).map((p) => [p, k])).sort((a, b) => b[0].length - a[0].length);
  // Order: the entry's own Block field, then the assignment overlay, then the prefix rule as a first guess, else U.
  const overlayPath = arg('block-assignment', BLOCK_ASSIGNMENT_FILE);
  const overlay = existsSync(overlayPath) ? JSON.parse(readFileSync(overlayPath, 'utf8')) : { blocks: {}, unplaced: {} };
  if (!existsSync(overlayPath)) console.warn(`WARNING: no block assignment at ${overlayPath}; features fall back to the prefix rule`);
  const knownBlocks = new Set(blockRows.map((r) => r.id));
  for (const f of features) {
    const text = f._blockField && knownBlocks.has(f._blockField) ? f._blockField : null;
    const assigned = overlay.blocks?.[f.id]?.block;
    const guess = prefixToBlock.find(([p]) => f.id.startsWith(p))?.[1];
    if (text) { f.parent = text; f.placed_by = 'text'; }
    else if (assigned && knownBlocks.has(assigned)) { f.parent = assigned; f.placed_by = 'assigned'; }
    else if (guess) { f.parent = guess; f.placed_by = 'prefix'; }
    else { f.parent = UNPLACED; f.placed_by = 'unplaced'; }
    if (assigned && !knownBlocks.has(assigned)) console.warn(`WARNING: ${f.id} assigned to unknown block ${assigned}; ignored`);
    delete f._blockField;
  }
  const usedBlocks = new Set([...SLICE_BLOCKS, ...features.map((f) => f.parent)]);
  const opsBlame = blameTimes(opsRepo, null, WORK_MAP_FILE.replace(/^smart-memory-ops\//, '')); // working file, as read
  const blocks = [];
  for (const row of blockRows) {
    if (!usedBlocks.has(row.id)) continue;
    blocks.push({ id: row.id, level: 'block', title: cap(row.title), status: BLOCK_STATUS.find(([re]) => re.test(row.state))[1], parent: null, priority: null, depends_on: [],
      source: { file: WORK_MAP_FILE, line: row.line }, last_changed: day(opsBlame[row.line] ?? 0) });
  }
  if (usedBlocks.has(UNPLACED)) {
    blocks.push({ id: UNPLACED, level: 'block', title: 'Not placed: no work-map block fits (listed in block-assignment.json unplaced)', status: 'PLANNED', parent: null, priority: null, depends_on: [],
      source: { file: BLOCKS_FILE, line: null }, last_changed: day(Number(git(opsRepo, ['log', '-1', '--format=%at', '--', 'status/work-map.blocks.json']).trim())) });
  }

  // 5e. Tasks: a feature's unit folders are <ID> and <ID>-<follow-on>; stamp rows whose feature names the code add their folders too
  const unitsDir = join(root, 'smart-memory-ops/units');
  const folders = new Set(readdirSync(unitsDir).filter((n) => { try { return statSync(join(unitsDir, n)).isDirectory(); } catch { return false; } }));
  const stamps = readStampRows(root);
  const byFeatureStamp = new Map();
  for (const [uid, rs] of stamps) for (const r of rs) for (const c of String(r.feature ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (!byFeatureStamp.has(c)) byFeatureStamp.set(c, new Set());
    byFeatureStamp.get(c).add(uid);
  }
  const featureIds = new Set(features.map((f) => f.id));
  const tasks = [];
  const taskOf = new Map();
  const followOns = (b) => [...folders].filter((n) => n.startsWith(b + '-') && FOLLOW_ON_RE.test(n.slice(b.length + 1)) && !featureIds.has(n));
  for (const f of features) {
    const bases = new Set();
    if (folders.has(f.id) || followOns(f.id).length) bases.add(f.id);
    for (const uid of byFeatureStamp.get(f.id) ?? []) if (folders.has(uid) && uid !== f.id) bases.add(uid);
    for (const b of bases) {
      if (taskOf.has(b)) continue; // one task, one feature: first claim wins
      const units = [...(folders.has(b) ? [b] : []), ...followOns(b).sort()];
      if (!units.length) continue;
      let v = null;
      for (const u of units) { const lv = lastVerdict(join(unitsDir, u)); if (lv?.line && (!v || lv.mtime > v.mtime)) v = lv; }
      const state = v ? verdictState(v.line) : null;
      const rows = units.flatMap((u) => stamps.get(u) ?? []);
      const pick = (k, fn) => { const ds = rows.map((r) => r[k]).filter((x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}/.test(x)).map((x) => x.slice(0, 10)).sort(); return ds.length ? fn(ds) : null; };
      const briefPath = join(unitsDir, units[0], 'brief.md');
      const briefHead = existsSync(briefPath) ? readFileSync(briefPath, 'utf8').split('\n').find((l) => /^#\s/.test(l)) : null;
      tasks.push({ id: b, level: 'task', title: cap(briefHead ? briefHead.replace(/^#\s+/, '') : b), parent: f.id,
        status: state ? (TASK_STATUS.find(([re]) => re.test(state))?.[1] ?? 'IN_PROGRESS') : 'IN_PROGRESS',
        priority: null, depends_on: [], units, verdict: state,
        stamps: { filed: pick('filed_at', (d) => d[0]), dispatched: pick('dispatched_at', (d) => d[0]), landed: pick('landed_at', (d) => d[d.length - 1]) },
        source: { file: `smart-memory-ops/units/${units[0]}`, line: null },
        last_changed: new Date(Math.max(...units.map((u) => folderMtime(join(unitsDir, u))))).toISOString().slice(0, 10) });
      taskOf.set(b, f.id);
    }
  }

  // 5f. Write and self-check
  const forms = { section: features.filter((f) => f._form === 'section').length, list: features.filter((f) => f._form === 'list').length };
  for (const f of features) delete f._form;
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  features.sort((a, b) => order.get(a.parent) - order.get(b.parent) || a.source.line - b.source.line);
  const records = [...blocks, ...features, ...tasks];
  const errors = [...validateRecords(records), ...checkTree(records)];
  const counts = { blocks: blocks.length, features: features.length, tasks: tasks.length, unit_folders: tasks.reduce((n, t) => n + t.units.length, 0), hand_fixes: fixes.length, rejects: rejects.length,
    features_by_form: forms, features_by_block: Object.fromEntries(blocks.map((b) => [b.id, features.filter((f) => f.parent === b.id).length])),
    features_with_tasks: new Set(tasks.map((t) => t.parent)).size, features_with_priority: features.filter((f) => f.priority).length,
    features_with_depends: features.filter((f) => f.depends_on.length).length,
    placed_by: features.reduce((m, f) => ({ ...m, [f.placed_by]: (m[f.placed_by] ?? 0) + 1 }), {}), ...notes };
  const doc = {
    _method: 'COMP-ROADMAP-TEST-SLICE-1 test roadmap, built by scripts/roadmap-test-slice-build.mjs; a snapshot for building against, never the live roadmap. The text roadmap stays the source.',
    source: { roadmap: ROADMAP_FILE, docs_sha: docsSha, baseline_sha: baseSha, since, ops_sha: git(opsRepo, ['rev-parse', 'HEAD']).trim(), built: new Date().toISOString() },
    slice_rule: `ids starting with ${prefixes.join(', ')} (roadmap prefixes of work-map blocks ${SLICE_BLOCKS.join(', ')}), plus ids not in ROADMAP.md at ${baseSha.slice(0, 8)} (last docs commit before ${since})`,
    counts, hand_fixes: fixes, rejects, records,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
  console.log(JSON.stringify({ out, ...counts, errors: errors.length }));
  for (const r of rejects) console.log(`REJECT ${r.line} ${r.reason} ${r.id} ${r.heading}`);
  for (const e of errors.slice(0, 20)) console.log(`ERROR ${e}`);
  process.exitCode = rejects.length || errors.length ? 1 : 0;
}

main();
