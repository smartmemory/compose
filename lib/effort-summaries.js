/**
 * effort-summaries.js — COMP-EFFORT-SUMMARIES-1: plain-words summaries of each effort, one cheap model pass per changed
 * effort, cached, every sentence tied to the source lines it rests on.
 *
 * The model gets numbered source lines (piece lines from wave files and VERDICT lines, ledger rows naming the effort,
 * open asks) and answers JSON where every sentence lists the numbers it rests on. The checker drops a sentence whose
 * numbers are empty or not in that effort's input, one that carries a number or time no cited line holds, and one that
 * shows a unit id or a file path. A field with no surviving sentence keeps the rule-built source title and its cites,
 * and the effort says `summary: "titles"`. One WARNING names the effort and why.
 *
 * COMP-OVERVIEW-1 (plan section 2): the effort line and the piece lines are asked for (the Overview's effort and step
 * drawers show them); the piece story (for, happened, blocks, who) is not, since its last reader, the retired unfold, is
 * gone. A story a model sends anyway is not kept. A story already in the cache still merges: the digest is input-based,
 * so cached work stays valid and `piece.story` keeps its contract shape (null when absent).
 *
 * GET /api/efforts never waits on a pass: merge() reads the cache, schedule() starts at most one pass, in the
 * background, after the response. All changed efforts go into ONE model call (owner-chat addendum). Settings:
 * .compose/compose.json "summaries" {enabled, model, min_interval_min, max_passes_per_day, max_input_rows,
 * max_efforts_per_pass}. Cache: <root>/.compose/data/effort-summaries.json, written under lockedUpdate.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { idInWords, namesId } from './efforts.js';
import { lockedUpdate } from './live-state.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
export const SUMMARY_DEFAULTS = Object.freeze({
  enabled: true, model: null, min_interval_min: 10, max_passes_per_day: 20, max_input_rows: 40, max_efforts_per_pass: 8,
  max_pieces_per_effort: 6,
});
export const CACHE_FILE = 'effort-summaries.json';
export const STORY_PARTS = ['for', 'happened', 'blocks', 'who'];
const LINE_MAX = 400; // characters of one source line handed to the model (and checked against)
const UNIT_ID_RE = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+\b/;
const PATH_RE = /(?:^|\s)[\w.~-]*\/[\w./-]+|\b[\w-]+\.(?:js|jsx|ts|py|md|json|ya?ml|jsonl)\b/;
const NUM_TOKEN_RE = /[A-Za-z0-9]*\d[A-Za-z0-9]*(?:[.:,/][A-Za-z0-9]*\d[A-Za-z0-9]*)*/g;
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const NUMBER_WORD_RE = new RegExp('\\b(' + NUMBER_WORDS.join('|') + ')\\b', 'gi');
const SGT_MS = 8 * 3600_000;

// ---- 2. Small helpers -----------------------------------------------------------------------------------------------
export const sgtDay = (ms) => new Date(ms + SGT_MS).toISOString().slice(0, 10);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clip = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, LINE_MAX);
const plainName = (name) => (UNIT_ID_RE.test(name) && name === name.toUpperCase() ? idInWords(name) : name);

export function summarySettings(raw) {
  const s = { ...SUMMARY_DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  for (const k of ['min_interval_min', 'max_passes_per_day', 'max_input_rows', 'max_efforts_per_pass', 'max_pieces_per_effort']) {
    if (!Number.isFinite(s[k]) || s[k] < 0) s[k] = SUMMARY_DEFAULTS[k];
  }
  s.enabled = s.enabled !== false;
  return s;
}

// ---- 3. Inputs and digest -------------------------------------------------------------------------------------------
/**
 * The pieces handed to the model: not-done ones first, in effort order, up to max. Measured 2026-12-14: a block of
 * 30+ pieces asked for a story each made the model write 15K-20K output tokens and cut its JSON short. Pieces left
 * out keep their source titles.
 */
export function modelPieces(effort, max = SUMMARY_DEFAULTS.max_pieces_per_effort) {
  const ps = effort.pieces ?? [];
  return [...ps.filter((p) => p.state !== 'done'), ...ps.filter((p) => p.state === 'done').reverse()].slice(0, max);
}

/**
 * The numbered-line input of one effort: its piece lines first, then its open asks, then the newest ledger rows that
 * name the effort or one of its pieces' units, up to maxRows. Each line is {cite, text}.
 */
export function effortInputs(effort, { ledger = [], waiting = [], maxRows = SUMMARY_DEFAULTS.max_input_rows, maxPieces = SUMMARY_DEFAULTS.max_pieces_per_effort } = {}) {
  const lines = [];
  for (const p of modelPieces(effort, maxPieces)) lines.push({ cite: p.line.cites[0] ?? null, text: clip(p.line.text), piece: p.id });
  for (const w of waiting) if (w.effort === effort.id) lines.push({ cite: 'ask:' + w.id, text: clip(w.title) });
  const ids = [effort.id, ...(effort.pieces ?? []).map((p) => p.today?.unit).filter(Boolean)];
  const rows = ledger.filter((r) => ids.some((id) => namesId(r.text, id)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, Math.max(0, maxRows - lines.length)).reverse();
  for (const r of rows) lines.push({ cite: 'ledger:' + r.day + ':' + r.id, text: clip((r.by ? r.by + ': ' : '') + r.text) });
  return lines.filter((l) => l.cite).slice(0, maxRows);
}

export function inputDigest(effort, lines) {
  const h = createHash('sha256');
  h.update(JSON.stringify([effort.name, (effort.pieces ?? []).map((p) => [p.id, p.name]), lines.map((l) => [l.cite, l.text])]));
  return h.digest('hex');
}

// ---- 4. Prompt ------------------------------------------------------------------------------------------------------
/**
 * One prompt for a batch of efforts. Source numbers are global across the batch; the checker accepts for an effort
 * only the numbers of its own lines. Returns {prompt, batch: [{key, effort, lines, numbers: Map<n, line>}]}.
 */
export function buildPrompt(items) {
  let n = 0;
  const batch = []; const parts = [];
  items.forEach(({ effort, lines, pieces }, i) => {
    const key = 'E' + (i + 1);
    const numbers = new Map();
    const sent = pieces ?? effort.pieces ?? [];
    const pieceKeys = new Map(sent.map((p, j) => [p.id, 'P' + (j + 1)]));
    parts.push(key + ': ' + plainName(effort.name));
    for (const p of sent) parts.push('  piece ' + pieceKeys.get(p.id) + ': ' + plainName(p.name));
    for (const l of lines) { n += 1; numbers.set(n, l); parts.push('  [' + n + '] ' + l.text); }
    batch.push({ key, effort, lines, numbers, pieceKeys });
  });
  const prompt = PROMPT_HEAD + parts.join('\n') + PROMPT_TAIL;
  return { prompt, batch };
}

const PROMPT_HEAD = `You write short plain-English status lines for a busy owner. Below are efforts (E1, E2, ...), each with its pieces (P1, P2, ...) and numbered source lines [n].

Rules:
- Every sentence lists in "src" the source numbers it rests on, only numbers listed under that same effort.
- Use only facts in the cited lines. Every number, version, sha or time you write must appear in a cited line.
- Name the thing first ("The release of 2.0.28 is held on core"), never a bare count ("3 held").
- Do not count things yourself ("four pieces are done", "two fixes"): name them instead ("the push piece is held"). Write a count only when that number is written in a cited line.
- No unit ids in capitals with hyphens, no file paths, no jargon. One or two sentences per field.

Efforts:
`;
const PROMPT_TAIL = `

Return ONLY JSON, no markdown:
{"efforts":[{"key":"E1","line":[{"text":"...","src":[1]}],"pieces":[{"key":"P1","line":[{"text":"...","src":[2]}]}]}]}`;

// ---- 5. Checker -----------------------------------------------------------------------------------------------------
/** Why a sentence is dropped, or null when it is kept. `numbers` is this effort's Map<n, line>. */
export function sentenceProblem(s, numbers) {
  if (!s || typeof s.text !== 'string' || !s.text.trim()) return 'empty sentence';
  const src = Array.isArray(s.src) ? s.src : [];
  if (!src.length) return 'no source cited';
  const bad = src.filter((n) => !numbers.has(n));
  if (bad.length) return 'cites ' + bad.join(',') + ', not in its input';
  if (UNIT_ID_RE.test(s.text)) return 'shows a unit id';
  if (PATH_RE.test(s.text)) return 'shows a file path';
  const hay = src.map((n) => numbers.get(n).text).join('\n');
  // A number counts only as a whole token of a cited line: "3" inside the sha "a3f9" or the id "DEMO-3" is no source
  // for "three". Measured 2026-12-14: substring matching let "Three of the pieces are done" through on a sha.
  for (const tok of s.text.match(NUM_TOKEN_RE) ?? []) {
    const t = tok.replace(/[.,:/]+$/, '');
    if (t && !new RegExp('(^|[^A-Za-z0-9-])' + escapeRe(t) + '(?![A-Za-z0-9-])').test(hay)) return 'number "' + t + '" is in none of its cited lines';
  }
  for (const w of s.text.match(NUMBER_WORD_RE) ?? []) {
    const i = NUMBER_WORDS.indexOf(w.toLowerCase());
    if (i > 1 && !new RegExp('\\b' + w + '\\b', 'i').test(hay) && !new RegExp('(^|[\\s(=:,])' + i + '(?=[\\s),.;:]|$)').test(hay)) return 'number "' + w + '" is in none of its cited lines';
  }
  return null;
}

/** Checked field: {line: {text, cites} | null, dropped: [why]}. Kept sentences join; cites are their lines' cites. */
export function checkField(sentences, numbers) {
  const dropped = []; const kept = [];
  for (const s of Array.isArray(sentences) ? sentences : []) {
    if (!s || typeof s.text !== 'string' || !s.text.trim()) continue; // an empty sentence says nothing: not written, not dropped
    const why = sentenceProblem(s, numbers);
    if (why) dropped.push(why + ': "' + String(s?.text ?? '').slice(0, 80) + '"'); else kept.push(s);
  }
  if (!kept.length) return { line: null, dropped };
  const cites = [...new Set(kept.flatMap((s) => s.src.map((n) => numbers.get(n).cite)))];
  return { line: { text: kept.map((s) => s.text.trim()).join(' '), cites }, dropped };
}

/** One effort's model answer, checked: {line, pieces: {pid: {line, story: null}}, dropped[]}. No story is kept (COMP-OVERVIEW-1). */
export function checkEffort(item, answer) {
  const dropped = [];
  const take = (sentences, where) => { const r = checkField(sentences, item.numbers); dropped.push(...r.dropped.map((d) => where + ': ' + d)); return r.line; };
  const line = take(answer?.line, 'line');
  const byKey = new Map((Array.isArray(answer?.pieces) ? answer.pieces : []).map((p) => [p?.key, p]));
  const pieces = {};
  for (const [pid, key] of item.pieceKeys) {
    const a = byKey.get(key);
    if (!a) continue;
    pieces[pid] = { line: take(a.line, key + ' line'), story: null };
  }
  return { line, pieces, dropped };
}

// ---- 6. Merge -------------------------------------------------------------------------------------------------------
/**
 * Put checked cached text onto the model document (in place). An entry counts only when its digest equals the
 * effort's current input digest; anything else shows the rule-built titles and summary "titles".
 */
export function mergeSummaries(doc, entries, digests) {
  for (const e of doc.efforts ?? []) {
    const c = entries?.[e.id];
    const fresh = c && c.digest === digests.get(e.id);
    // effort.summary covers the effort's own line and every sentence of its pass; piece.summary covers that piece's line
    // (a piece past max_pieces_per_effort, or with no checked sentence, keeps its source title and says titles).
    e.summary = fresh && c.line && !(c.dropped ?? []).length ? 'model' : 'titles';
    if (fresh && c.line) e.line = c.line;
    for (const p of e.pieces ?? []) {
      const cp = fresh ? c.pieces?.[p.id] : null;
      const title = p.line; // the rule-built source title and its cites: what a part with no checked sentence shows
      p.summary = cp?.line ? 'model' : 'titles';
      if (cp?.line) p.line = cp.line;
      if (cp?.story) p.story = Object.fromEntries(STORY_PARTS.map((k) => [k, cp.story[k] ?? title]));
    }
  }
  doc.summary = 'titles'; // the opening stays rule-built (lib/efforts.js opening()), every name spelled out
  return doc;
}

// ---- 7. Cache -------------------------------------------------------------------------------------------------------
const emptyCache = () => ({ version: 1, day: null, passesToday: 0, lastPassAt: null, lastWarning: null, warned: {}, attempts: {}, entries: {}, runs: [] });

export function readCache(file) {
  if (!existsSync(file)) return emptyCache();
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  if (!doc || typeof doc !== 'object' || doc.version !== 1) throw new Error('effort summaries cache has an unknown shape');
  return { ...emptyCache(), ...doc };
}

function rollDay(c, day) {
  if (c.day !== day) { c.day = day; c.passesToday = 0; c.warned = {}; }
}

// ---- 8. Runner ------------------------------------------------------------------------------------------------------
/**
 * The summarizer of one data dir. deps: {dataDir, settings(): raw "summaries" object, run(prompt, {model}): Promise<
 * {ok, data, usage, durationMs, costUsd, why}>, warn, now}. merge() never waits; schedule() starts at most one pass.
 */
export function createEffortSummarizer({ dataDir, settings, run, warn = console.warn, now = Date.now }) {
  const file = join(dataDir, CACHE_FILE);
  let cache = null; let cacheKey = null; let running = null; let unreadable = false;
  const load = () => {
    let key = null;
    try { const st = statSync(file); key = st.mtimeMs + ':' + st.size; } catch { key = 'none'; }
    if (key !== cacheKey) {
      unreadable = false;
      try { cache = readCache(file); } catch (e) { unreadable = true; warnOnce('cache', 'the summaries cache could not be read (' + e.message + '): source titles show'); cache = emptyCache(); }
      cacheKey = key;
    }
    return cache;
  };
  const update = (fn) => lockedUpdate({ dataDir, lockName: 'effort-summaries.lock', file, read: () => readCache(file),
    lockedError: () => new Error('effort summaries cache is locked by another writer') }, (c) => { rollDay(c, sgtDay(now())); return fn(c); });
  let lastWarning = null;
  function warnOnce(effortId, why) {
    const day = sgtDay(now());
    const c = cache ?? emptyCache();
    if (c.warned?.[effortId + '|' + why] === day) return;
    const msg = '[efforts] WARNING summaries for ' + effortId + ': ' + why;
    warn(msg); lastWarning = { at: new Date(now()).toISOString(), text: msg };
    try { update((s) => { s.warned[effortId + '|' + why] = day; s.lastWarning = lastWarning; }); } catch { /* the warning was logged; the record of it is best effort */ }
    if (cache) { cache.warned = { ...(cache.warned ?? {}), [effortId + '|' + why]: day }; }
  }

  function prepare(doc, src) {
    const cfg = summarySettings(settings());
    const items = (doc.efforts ?? []).filter((e) => e.kind !== 'ask' && (e.pieces ?? []).length)
      .map((effort) => {
        const pieces = modelPieces(effort, cfg.max_pieces_per_effort);
        const lines = effortInputs(effort, { ledger: src?.ledger ?? [], waiting: doc.waiting ?? [], maxRows: cfg.max_input_rows, maxPieces: cfg.max_pieces_per_effort });
        return { effort, pieces, lines, digest: inputDigest(effort, lines) };
      });
    return { cfg, items, digests: new Map(items.map((i) => [i.effort.id, i.digest])) };
  }

  /** Merge the cache into the document; returns {doc, plan} where plan feeds schedule(). Never waits on a model. */
  function merge(doc, src) {
    const plan = prepare(doc, src);
    mergeSummaries(doc, load().entries, plan.digests);
    return { doc, plan };
  }

  function due(plan) {
    const c = load(); const t = now();
    return plan.items.filter((i) => c.entries?.[i.effort.id]?.digest !== i.digest
      && !(c.attempts?.[i.effort.id] && t - Date.parse(c.attempts[i.effort.id]) < plan.cfg.min_interval_min * 60_000));
  }

  /** Start one background pass over every changed effort, unless one runs, the model is off or the cap is reached. */
  function schedule(plan) {
    if (running) return running;
    const changed = due(plan);
    if (!changed.length) return null;
    const c = load();
    const day = sgtDay(now());
    const passes = c.day === day ? c.passesToday : 0;
    const stop = !plan.cfg.enabled ? 'the model is off (summaries.enabled is false): source titles show'
      : passes >= plan.cfg.max_passes_per_day ? 'the daily cap of ' + plan.cfg.max_passes_per_day + ' passes is reached: source titles show until tomorrow' : null;
    if (stop) { for (const i of changed) warnOnce(i.effort.id, stop); return null; }
    running = pass(changed.slice(0, plan.cfg.max_efforts_per_pass), plan.cfg).finally(() => { running = null; });
    return running;
  }

  async function pass(items, cfg) {
    const at = new Date(now()).toISOString();
    update((s) => { s.passesToday += 1; s.lastPassAt = at; for (const i of items) s.attempts[i.effort.id] = at; });
    const { prompt, batch } = buildPrompt(items);
    let r;
    try { r = await run(prompt, cfg.model ? { model: cfg.model } : {}); } catch (e) { r = { ok: false, why: 'pass failed: ' + e.message }; }
    const runRow = { at, efforts: items.map((i) => i.effort.id), ok: !!r?.ok, why: r?.why ?? null, usage: r?.usage ?? null, durationMs: r?.durationMs ?? null, costUsd: r?.costUsd ?? null, promptChars: prompt.length };
    if (!r?.ok) {
      const why = r?.why === 'missing' ? 'the claude CLI is missing: source titles show' : 'the model pass failed (' + (r?.why ?? 'no result') + '): source titles show';
      for (const i of items) warnOnce(i.effort.id, why);
      update((s) => { s.runs = [...s.runs, runRow].slice(-20); });
      return runRow;
    }
    const answers = new Map((Array.isArray(r.data?.efforts) ? r.data.efforts : []).map((a) => [a?.key, a]));
    const results = batch.map((b, i) => ({ id: b.effort.id, digest: items[i].digest, sent: [...b.pieceKeys.keys()], checked: checkEffort(b, answers.get(b.key)) }));
    for (const x of results) if (x.checked.dropped.length) warnOnce(x.id, x.checked.dropped.length + ' sentence(s) dropped, the source title shows instead: ' + x.checked.dropped.slice(0, 3).join('; '));
    update((s) => {
      for (const x of results) s.entries[x.id] = { digest: x.digest, at, line: x.checked.line, pieces: x.checked.pieces, sent: x.sent, dropped: x.checked.dropped };
      s.runs = [...s.runs, runRow].slice(-20);
    });
    return runRow;
  }

  function status() {
    const c = load(); const cfg = summarySettings(settings()); const day = sgtDay(now());
    // A cache that could not be read says nothing about today's calls: null, never 0.
    const passesToday = unreadable ? null : c.day === day ? c.passesToday : 0;
    return { enabled: cfg.enabled, model: cfg.model, day, passesToday, cap: cfg.max_passes_per_day,
      minIntervalMin: cfg.min_interval_min, running: !!running, lastPassAt: c.lastPassAt, lastWarning: lastWarning ?? c.lastWarning,
      cached: Object.keys(c.entries ?? {}).length, runs: (c.runs ?? []).slice(-5) };
  }

  return { merge, schedule, status, idle: () => running ?? Promise.resolve(null) };
}
