/**
 * efforts.js — COMP-EFFORTS-MODEL-1: one efforts model, "what is being worked on, by name", from the records already kept.
 *
 * Pure: sources in (read by lib/efforts-sources.js), model out (contracts/efforts.schema.json). No file, clock or network
 * access here. Rules (plan units/COMP-UX-TABS-WAVE-1/plan.md, default by job-15-opus, not owner-set):
 *   1. a wave (claims record or recent wave file) is one effort; its pieces are its steps; state from the Stratum run.
 *   2. a release unit (REL-*) with a VERDICT in the window is one effort; its pieces are the VERDICT's repo=value pairs.
 *   3. any other unit active in the window is grouped under its work-map block, one effort per block.
 *   4. state: you (open ask names it) > held > moving > next > wait > done; unknown when the source of a state could not be read.
 *   5. beats: ledger rows naming the effort or a piece's unit, newest last, at most beats_max.
 *   6. parked: work-map rows whose Standing starts with PARKED or HELD.
 *   7. "since you looked" comes from the caller; the server stores no per-user time.
 * Nothing is inferred from free text except whole-id matches of ids that exist as a field of a source (a unit folder, a
 * wave id), the same rule as unit-record.js ledgerEntriesFor.
 */

import { activeForUnit } from './decision-place.js';
import { JOB_END_WORDS, takenStepWords } from './job-end-words.js';
import { UNASSIGNED, areasOf, dedupeEdges, groupUnits, linkEfforts, memberArea, recordLinks, workLinksOf } from './efforts-areas.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
export const STATE_ORDER = ['you', 'held', 'moving', 'next', 'wait', 'done', 'unknown'];
export const DEFAULTS = Object.freeze({ window_days: 3, beats_max: 8 });
const DONE_WORDS = new Set(['LANDED', 'DONE', 'RELEASED', 'CLEAN', 'ACCEPTED', 'COMPLETE', 'COMPLETED', 'DEPLOYED', 'WALKED', 'MERGED', 'FIXED']);
const HELD_WORDS = new Set(['HELD', 'NOT-DONE', 'BLOCKED', 'FAILED', 'INVALID', 'REFUSED', 'STOPPED']);
const WAIT_WORDS = new Set(['READY']);
const SHA_RE = /^[0-9a-f]{7,40}$/;
const PUBLISH_KEYS = new Set(['pypi', 'npm']); // yes/no pairs count as pieces only for these
const UNIT_TOKEN_RE = /[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)+/g;
const COUNT_WORDS = new Set(['of', 'and', 'more', 'done', 'steps', 'step', 'held', 'moving', 'next', 'wait', 'waits', 'choices',
  'choice', 'on', 'you', 'the', 'rest', 'is', 'are', 'pieces', 'piece', 'items', 'item', 'open', 'total', 'running', 'ready']);

// ---- 2. Small helpers -----------------------------------------------------------------------------------------------
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function namesId(text, id) {
  if (typeof text !== 'string' || !id || !text.includes(id)) return false;
  return new RegExp('(^|[^A-Za-z0-9_-])' + escapeRe(id) + '(?![A-Za-z0-9_-])').test(text);
}
/** True when the text names a thing: some word left after numbers, shas and count words are removed (N1). */
export function namesAThing(text) {
  if (typeof text !== 'string') return false;
  const words = text.replace(/\b[0-9a-f]{7,40}\b/g, ' ').split(/[^A-Za-z]+/).filter((w) => w.length >= 3 && !COUNT_WORDS.has(w.toLowerCase()));
  return words.length > 0;
}
export function idInWords(id) {
  const s = String(id).toLowerCase().replace(/[-_]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function listNames(raw, max = 3) {
  const names = raw.map((n) => String(n).replace(/[.\s]+$/, ''));
  if (names.length <= max) return names.join(', ');
  return names.slice(0, max).join(', ') + ' and ' + (names.length - max) + ' more';
}
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const toMs = (v) => (typeof v === 'number' ? v : (typeof v === 'string' ? Date.parse(v) : NaN));
const stateRank = (s) => { const i = STATE_ORDER.indexOf(s); return i < 0 ? STATE_ORDER.length : i; };
export function verdictWord(line) {
  const m = /^VERDICT:\s*([A-Z][A-Z-]*)/.exec(String(line ?? '').trim());
  return m ? m[1] : null;
}
export function verdictState(word) {
  if (!word) return 'moving';
  if (DONE_WORDS.has(word)) return 'done';
  if (HELD_WORDS.has(word)) return 'held';
  if (WAIT_WORDS.has(word)) return 'wait';
  return 'moving';
}
/** Effort state from its pieces (rule 4, ask part applied by the caller). */
export function effortState(pieces) {
  if (!pieces.length) return 'wait';
  for (const s of ['held', 'moving', 'next']) if (pieces.some((p) => p.state === s)) return s;
  if (pieces.some((p) => p.state === 'unknown')) return 'unknown';
  return pieces.every((p) => p.state === 'done') ? 'done' : 'wait';
}
/** Unit ids named in ledger rows of the window that exist as unit folders (rule 3 activity). */
export function activeUnits(rows, unitIds) {
  const out = new Set();
  for (const r of rows) for (const tok of String(r.text ?? '').match(UNIT_TOKEN_RE) ?? []) if (unitIds.has(tok)) out.add(tok);
  return out;
}
export function globMatch(glob, id) {
  return new RegExp('^' + glob.split('*').map(escapeRe).join('.*') + '$').test(id);
}
export function blockOf(blocks, id) {
  for (const [key, b] of Object.entries(blocks ?? {})) {
    if (key.startsWith('_') || !Array.isArray(b?.units)) continue;
    if (b.units.some((g) => globMatch(g, id))) return key;
  }
  return null;
}
/** VERDICT tokens -> release pieces: sha or yes = done, held:<why> = held, no = wait; other tokens are not repos. */
export function releasePairs(line) {
  const out = [];
  for (const tok of String(line).split(/\s+/)) {
    const m = /^([a-z][a-z0-9_]*)=(\S+)$/.exec(tok);
    if (!m) continue;
    const [, repo, v] = m;
    const publish = PUBLISH_KEYS.has(repo);
    if (SHA_RE.test(v) || (publish && v === 'yes')) out.push({ repo, value: v, state: 'done' });
    else if (v.startsWith('held:')) out.push({ repo, value: v, state: 'held', why: v.slice(5) });
    else if (publish && v === 'no') out.push({ repo, value: v, state: 'wait' });
  }
  return out;
}
export function versionIn(line) {
  return (/(?:^|\s)(\d+\.\d+\.\d+)(?=\s|$)/.exec(String(line)) ?? [])[1] ?? null;
}

// ---- 3. Beats -------------------------------------------------------------------------------------------------------
function beatKind(text) {
  if (/\bOWNER\b/.test(text)) return 'you';
  const words = text.match(/\b[A-Z][A-Z-]{2,}\b/g) ?? [];
  if (words.some((w) => HELD_WORDS.has(w))) return 'held';
  if (words.some((w) => DONE_WORDS.has(w))) return 'done';
  return 'moving';
}
function beatsFor(ledger, ids, max) {
  const hit = ledger.filter((r) => ids.some((id) => namesId(r.text, id)));
  hit.sort((a, b) => toMs(a.at) - toMs(b.at));
  return hit.slice(-max).map((r) => ({ at: r.at, text: (r.by ? r.by + ': ' : '') + String(r.text).slice(0, 240), kind: beatKind(String(r.text)), cite: 'ledger:' + r.day + ':' + r.id }));
}

// ---- 4. Waves -------------------------------------------------------------------------------------------------------
function wavePiece(w, step, byStep) {
  const pid = w.id + '#' + step.id;
  const cite = 'wave:' + w.id + '#' + step.id;
  const name = step.title || (step.unit ? step.unit : idInWords(step.id));
  const fs = w.flow?.steps?.[step.id];
  const claim = step.jobEnd === false ? null : w.claims?.claims?.[step.id]; // false: a claim for an earlier hand-out holds nothing
  let state; let text;
  const afterNames = (step.after ?? []).map((a) => byStep.get(a)?.title || byStep.get(a)?.unit || a);
  if (w.flowError) {
    state = 'unknown'; text = name + ': state unknown, the Stratum run could not be read';
  } else if (w.claimsError) {
    state = 'unknown'; text = name + ': state unknown, the record of who builds it could not be read';
  } else if (!w.flow) {
    state = (step.after ?? []).length ? 'wait' : 'next';
    text = state === 'next' ? name + ': ready to start, the wave has no Stratum run yet' : name + ': waits on ' + listNames(afterNames) + ' (no Stratum run yet)';
  } else if (fs?.status === 'succeeded') {
    const sha = fs.output?.sha ?? fs.attempts?.at?.(-1)?.result?.sha;
    state = 'done'; text = name + ': done' + (sha ? ' at ' + sha : '');
  } else if (fs?.status === 'failed') {
    state = 'held'; text = name + ': held, the step failed in the Stratum run';
  } else if (fs?.status === 'waiting_gate') {
    state = 'wait'; text = name + ': waits at its gate';
  } else if (fs?.status === 'ready' || fs?.status === 'running') {
    const over = step.jobEnd && takenStepWords(claim?.label, step.jobEnd.end, step.jobEnd.at);
    if (claim?.status === 'failed') { state = 'held'; text = name + ': held, its build ' + (claim.label ?? '') + ' failed'; }
    else if (over?.unknown) { state = 'unknown'; text = name + ': ' + over.text; }
    else if (over) { state = over.ok ? 'wait' : 'held'; text = name + (over.ok ? ': ' : ': held, ') + over.text; }
    else if (claim) { state = 'moving'; text = name + ': in build' + (claim.label ? ' (' + claim.label + ')' : ''); }
    else { state = 'next'; text = name + ': ready to start'; }
  } else {
    state = 'wait'; text = afterNames.length ? name + ': waits on ' + listNames(afterNames) : name + ': waits its turn';
  }
  // Only a completed observation from the named run belongs in history.
  // An earlier failed attempt does not identify a retry still in progress.
  const last = Array.isArray(fs?.attempts) ? fs.attempts.at(-1) : null;
  // An unfinished run may have no result yet. Bind the step without inventing its next attempt.
  const workflow = fs && typeof w.flow?.id === 'string' && w.flow.id && w.flow.id === w.claims?.run_id
    ? { run: w.flow.id, step: step.id, wave: w.id } : null;
  const recorded = last && workflow &&
    Number.isSafeInteger(last.attempt) && last.attempt > 0 &&
    typeof last.at === 'string' && Number.isFinite(Date.parse(last.at)) &&
    fs.attempts.filter(a => a?.attempt === last.attempt).length === 1
    ? { run: w.flow.id, step: step.id, number: last.attempt, at: last.at } : null;
  const doneAt = state === 'done' ? (fs?.attempts?.at?.(-1)?.at ?? claim?.done_at ?? null) : null;
  return { piece: { id: pid, name, state, ...(workflow && { workflow }), ...(recorded && { recorded }), ...(state === 'done' && { doneAt }), line: { text, cites: [cite] }, story: null, today: { unit: step.unit ?? null, ...(step.gone && { gone: true }) } }, doneAt, cite };
}

function waveEffort(w, ledger, max) {
  const byStep = new Map(w.steps.map((s) => [s.id, s]));
  const built = w.steps.map((s) => wavePiece(w, s, byStep));
  const pieces = built.map((b) => b.piece);
  const ids = [w.id, ...w.steps.map((s) => s.unit).filter(Boolean)];
  const missing = [];
  if (w.flowError) missing.push('Stratum run ' + (w.claims?.run_id ?? '?') + ' could not be read (' + w.flowError + ')');
  if (w.claimsError) missing.push('wave claims could not be read (' + w.claimsError + ')');
  const times = [w.mtimeMs, ...Object.values(w.claims?.claims ?? {}).flatMap((c) => [toMs(c.at), toMs(c.done_at)]),
    ...Object.values(w.flow?.steps ?? {}).flatMap((s) => (s.attempts ?? []).map((a) => toMs(a.at)))].filter(Number.isFinite);
  const edges = w.steps.flatMap((s) => (s.after ?? []).filter((a) => byStep.has(a)).map((a) => ({ from: w.id + '#' + a, to: w.id + '#' + s.id, kind: 'after', label: 'comes before', cite: 'wave:' + w.id + '#' + s.id, evidence: [{ label: 'wave step after', cite: 'wave:' + w.id + '#' + s.id }] })));
  const e = baseEffort({ id: w.id, kind: 'wave', name: w.name, pieces, visKind: 'steps', beats: beatsFor(ledger, ids, max), updatedMs: Math.max(...times), missing });
  return { effort: e, edges, done: built.filter((b) => b.doneAt).map((b) => ({ at: b.doneAt, text: b.piece.name + ' (' + w.name + ')', effort: w.id, cite: b.cite })) };
}

// ---- 5. Releases ----------------------------------------------------------------------------------------------------
function releaseEffort(r, ledger, max) {
  const byRepo = new Map();
  let version = null;
  const reports = [...r.reports].sort((a, b) => a.mtimeMs - b.mtimeMs);
  for (const rep of reports) {
    version = versionIn(rep.line) ?? version;
    for (const p of releasePairs(rep.line)) byRepo.set(p.repo, { ...p, rep });
  }
  const pieces = [...byRepo.values()].map((p) => {
    const cite = 'verdict:' + p.rep.unit + '/' + p.rep.file + ':' + p.rep.lineNo;
    const text = p.state === 'done' ? p.repo + ': ' + (p.value === 'yes' ? 'out' : 'shipped at ' + p.value)
      : p.state === 'held' ? p.repo + ': held, ' + p.why.replace(/[-_]+/g, ' ') : p.repo + ': not yet';
    return { piece: { id: r.id + '#' + p.repo, name: p.repo, state: p.state, line: { text, cites: [cite] }, story: null, today: { unit: p.rep.unit } }, at: p.rep.mtimeMs, cite };
  });
  const name = version ? 'Release ' + version : (r.title || idInWords(r.id));
  const newest = reports.at(-1);
  const e = baseEffort({ id: r.id, kind: 'release', name, pieces: pieces.map((p) => p.piece), visKind: 'chain', beats: beatsFor(ledger, [r.id, ...r.subIds], max), updatedMs: newest?.mtimeMs, missing: [] });
  return { effort: e, done: pieces.filter((p) => p.piece.state === 'done').map((p) => ({ at: iso(p.at), text: p.piece.name + ' in ' + name, effort: r.id, cite: p.cite })) };
}

// ---- 6. Blocks ------------------------------------------------------------------------------------------------------
function unitPiece(u) {
  const word = verdictWord(u.verdict?.line);
  const end = u.verdict || u.verdictError ? null : u.jobEnd?.end; // named in the ledger, no verdict: its job says whether it is worked on
  const state = u.verdictError ? 'unknown' : end ? (end === 'ended' ? 'wait' : 'held') : verdictState(word);
  const name = u.title || u.id;
  const cites = u.verdict ? ['verdict:' + u.id + '/' + u.verdict.file + ':' + u.verdict.lineNo] : [];
  const text = u.verdict ? name + ': ' + String(u.verdict.line).replace(/^VERDICT:\s*/, '').slice(0, 160)
    : end ? name + ': ' + (end === 'ended' ? '' : 'held, ') + 'its last job ' + JOB_END_WORDS[end] + ', no VERDICT yet'
    : name + (u.verdictError ? ': state unknown, its report could not be read' : ': active in the ledger, no VERDICT yet');
  return { piece: { id: u.id, name, state, line: { text, cites }, story: null, today: { unit: u.id } }, at: u.verdict?.mtimeMs, cite: cites[0] };
}

/** A feature group or a lone unit (efforts-areas.js groupUnits) -> one effort, its units as steps. */
function groupEffort(g, ledger, max) {
  const built = g.units.map(unitPiece);
  const pieces = built.map((b) => b.piece);
  const beats = beatsFor(ledger, [...(g.feature ? [g.feature] : []), ...g.units.map((u) => u.id)], max);
  const e = baseEffort({ id: g.id, kind: g.kind, name: g.name, pieces, visKind: 'pips', beats, updatedMs: toMs(beats.at(-1)?.at), missing: [] });
  placeOn(e, g, g.feature);
  return { effort: e, done: built.filter((b) => b.piece.state === 'done' && b.cite).map((b) => ({ at: iso(b.at), text: b.piece.name + ' (' + g.name + ')', effort: e.id, cite: b.cite })) };
}

function placeOn(e, place, feature = null) {
  e.area = place.area;
  if (place.areaWhy) e.areaWhy = place.areaWhy;
  e.feature = feature;
}

// ---- 7. Shared effort shape -----------------------------------------------------------------------------------------
function effortLine(name, pieces, missing) {
  const by = (s) => pieces.filter((p) => p.state === s).map((p) => p.name);
  const parts = [];
  const held = by('held'); const moving = by('moving'); const next = by('next'); const done = by('done'); const wait = by('wait'); const unknown = by('unknown');
  if (held.length) parts.push('held: ' + listNames(held));
  if (moving.length) parts.push('moving: ' + listNames(moving));
  if (next.length) parts.push('next: ' + listNames(next));
  if (!held.length && !moving.length && !next.length && wait.length) parts.push('waiting: ' + listNames(wait));
  if (unknown.length) parts.push('state unknown: ' + listNames(unknown));
  if (done.length && done.length === pieces.length) parts.push('all done (last: ' + done.at(-1) + ')');
  else if (done.length) parts.push('done: ' + listNames(done.slice(-2).reverse(), 2));
  let text = name + (parts.length ? ' — ' + parts.join('; ') : ' — nothing read yet');
  if (missing.length) text += '. ' + missing.join('; ') + '.';
  const cites = [...new Set(pieces.filter((p) => p.state !== 'done' || done.length === pieces.length).flatMap((p) => p.line.cites))].slice(0, 6);
  return { text, cites };
}

function baseEffort({ id, kind, name, pieces, visKind, beats, updatedMs, missing }) {
  const count = (s) => pieces.filter((p) => p.state === s).length;
  const vis = visKind === 'steps'
    ? { kind: 'steps', total: pieces.length, done: count('done'), running: count('moving'), ready: count('next'), nodes: pieces.map((p) => ({ id: p.id, state: p.state })) }
    : { kind: visKind, nodes: pieces.map((p) => ({ id: p.id, state: p.state })) };
  const nextPiece = pieces.find((p) => p.state === 'next') ?? pieces.find((p) => p.state === 'wait');
  const e = { id, kind, name, state: effortState(pieces), line: effortLine(name, pieces, missing), vis, beats, next: nextPiece ? nextPiece.name : null, pieces, updatedAt: iso(updatedMs) };
  if (missing.length) e.missing = missing;
  return e;
}

// ---- 8. Asks --------------------------------------------------------------------------------------------------------
export function attachAsks(asks, efforts) {
  const waiting = [];
  const edges = [];
  const askEfforts = [];
  for (const a of asks) {
    const hay = a.id + '\n' + (a.text ?? '') + '\n' + (a.title ?? '') + '\n' + (a.unit ?? ''); // 007: the recorded unit ties it too
    // An explicit unit takes precedence over every mention in the question.
    // A unit can occur in several waves, so only an unambiguous binding opens a step.
    const matches = a.unit ? efforts.flatMap(e => e.pieces
      .filter(p => activeForUnit(p, a.unit)).map(p => ({ e, p }))) : [];
    const bound = matches.length === 1 ? matches[0] : null;
    const named = efforts.filter(e => e.state !== 'done' && (a.unit
      ? e.id === a.unit && !e.pieces.some(p => p.today?.unit === a.unit)
      : namesId(hay, e.id) || e.pieces.some(p => activeForUnit(p, p.today?.unit) && namesId(hay, p.today.unit))));
    const target = bound?.e ?? (!matches.length && named.length === 1 ? named[0] : null);
    const cite = (a.src === 'records' ? 'project-ask:' : 'ask:') + a.id;
    const title = a.title || a.id;
    if (target) {
      target.state = 'you';
      edges.push({ from: cite, to: target.id, kind: 'owner', label: 'waits on your answer', cite, evidence: [{ label: 'open ask', cite }], fromArea: null, toArea: target.area ?? null });
    } else {
      askEfforts.push({ id: cite, kind: 'ask', area: null, feature: null, name: title, state: 'you', line: { text: title + ' — waits on your answer', cites: [cite] }, vis: { kind: 'full' }, beats: [], next: null, pieces: [], updatedAt: a.at ?? null });
    }
    waiting.push({ id: a.id, ...(bound && { step: bound.p.id }),
      ...(matches.length > 1 && { matchCount: matches.length }),
      ...(a.action && { action: a.action }), ...(a.text && { text: a.text }), ...(a.version ? { version: a.version } : {}), title, line: { text: title + (target ? ' (holds ' + target.name + ')' : ''), cites: [cite] }, options: a.options ?? [], src: a.src, effort: target ? target.id : cite,
      ...(a.unit ? { unit: a.unit } : {}), ...(target ? { holds: target.name } : {}), ...(a.at ? { asked_at: a.at } : {}), ...(a.recommended ? { recommended: a.recommended } : {}) });
  }
  return { waiting, edges, askEfforts };
}

// ---- 9. Placement context ------------------------------------------------------------------------------------------
/** What efforts-areas.js needs, read once per build: the map's areas, the roadmap join, stamps and dependency lists. */
function placeContext(src) {
  const mapOk = src.sources?.blocks?.ok !== false && Array.isArray(src.mapRows);
  const roadmap = src.roadmap ?? null;
  const ctx = {
    blocks: src.blocks, roadmap, links: recordLinks(roadmap), areaKeys: new Set((src.mapRows ?? []).map((r) => r.key)),
    featureDeps: src.featureDeps ?? null, stamps: src.stamps ?? null, unitRecords: src.unitRecords ?? null, unitIds: new Set(src.unitIds ?? []), mapOk,
    warn: src.warn ?? console.warn, warned: new Set(),
    noMap: { area: UNASSIGNED, areaWhy: src.sources?.blocks?.why === 'ENOENT' ? 'there is no work map file' : 'the work map could not be read' } /* sources.blocks.why keeps the raw reason */,
  };
  ctx.place = (id, units, wave = false) => (mapOk ? memberArea(id, units, ctx, { wave }) : ctx.noMap);
  return ctx;
}

// ---- 10. Public API --------------------------------------------------------------------------------------------------
/**
 * Build the model. \`src\` (from efforts-sources.js): {now, since, settings, sources, waves[], releases[], units[], blocks,
 * blockNames, ledger[], asks[], parked[], seats}. Returns the contracts/efforts.schema.json document.
 */
export function buildEfforts(src) {
  const max = src.settings?.beats_max ?? DEFAULTS.beats_max;
  const ledger = src.ledger ?? [];
  const efforts = []; let edges = []; let done = [];
  const ctx = placeContext(src);
  for (const w of src.waves ?? []) {
    const r = waveEffort(w, ledger, max);
    placeOn(r.effort, ctx.place(w.id, w.steps.map((s) => s.unit).filter(Boolean), true));
    efforts.push(r.effort); edges.push(...r.edges); done.push(...r.done);
  }
  for (const rel of src.releases ?? []) {
    const r = releaseEffort(rel, ledger, max);
    placeOn(r.effort, ctx.place(rel.id, rel.subIds ?? []));
    efforts.push(r.effort); done.push(...r.done);
  }
  for (const g of groupUnits(src.units ?? [], ctx)) {
    const r = groupEffort(ctx.mapOk ? g : { ...g, ...ctx.noMap }, ledger, max);
    efforts.push(r.effort); done.push(...r.done);
  }
  const { waiting, edges: askEdges, askEfforts } = attachAsks(src.asks ?? [], efforts);
  const linked = linkEfforts(efforts, ctx);
  edges = dedupeEdges([...askEdges, ...edges, ...linked.edges]);
  efforts.push(...askEfforts);
  efforts.sort((a, b) => stateRank(a.state) - stateRank(b.state) || String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  const sinceMs = src.since ? Date.parse(src.since) : null;
  done = Number.isFinite(sinceMs) ? done.filter((d) => Date.parse(d.at) > sinceMs).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)) : [];
  const doneNote = !src.since ? 'first visit: nothing to compare against yet'
    : done.length ? 'finished since ' + src.since : 'nothing finished since ' + src.since;
  return {
    asOf: iso(src.now), since: src.since ?? null, sources: src.sources,
    opening: opening(waiting, efforts, src.sources),
    waiting, efforts, edges, done, doneNote,
    areas: areasOf(src.mapRows ?? [], efforts, ctx.mapOk), links: linked.links, workLinks: workLinksOf(efforts, ctx),
    parked: (src.parked ?? []).map((p) => ({ name: p.name, cite: p.wave ? 'wave:' + p.wave + '#file' : 'map:' + p.key })),
    seats: seatsOf(src.seats),
  };
}

/** What the efforts themselves are read from; one of them unread means the list can be short (A06 F7). */
const EFFORT_SOURCES = ['ledger', 'waves', 'verdicts'];

function opening(waiting, efforts, sources) {
  const cites = [];
  let text;
  const unread = sources?.asks && !sources.asks.ok ? sources.asks.why : null;
  if (unread && !waiting.length) text = 'Your open choices could not be read (' + unread + ').';
  else if (!waiting.length) text = sources?.asks?.absent ? 'No decisions are recorded here yet.' : 'Nothing waits on you.';
  else {
    text = (waiting.length === 1 ? 'One choice waits on you: ' : waiting.length + ' choices wait on you: ') + listNames(waiting.map((w) => w.title)) + '.';
    if (unread) text += ' Others could not be read (' + unread + ').';
    cites.push(...waiting.map((w) => w.line.cites[0]));
  }
  const held = efforts.filter((e) => e.state === 'held');
  if (held.length) {
    text += ' ' + listNames(held.map((e) => e.name)) + (held.length === 1 ? ' is' : ' are') + ' held; the rest is moving.';
    cites.push(...held.flatMap((e) => e.line.cites.slice(0, 1)));
  } else {
    const moving = efforts.filter((e) => e.state === 'moving');
    const gone = EFFORT_SOURCES.filter((k) => sources?.[k]?.ok === false);
    if (moving.length) text += ' ' + listNames(moving.map((e) => e.name)) + (moving.length === 1 ? ' is' : ' are') + ' moving.';
    else text += gone.length ? ' What is moving is unknown (could not read: ' + gone.join(', ') + ').' : ' No effort is moving.';
  }
  return { text, cites };
}

/** Seat bars: both windows labelled, the status the reader gave (COMP-OVERVIEW-1); room kept for older readers. */
function seatsOf(seats) {
  if (!Array.isArray(seats)) return null;
  const bars = seats.map((s) => {
    const b = { name: s.label, room: s.room };
    if (s.vendor) b.vendor = s.vendor;
    if (s.id) b.id = s.id;
    if (s.fiveH) { b.fiveH = s.fiveH; b.sevenD = s.sevenD; }
    if (s.status) b.status = s.status;
    if (s.statusWhy) b.statusWhy = s.statusWhy;
    return b;
  });
  const win = (w, tag) => (w && w.left !== null ? tag + ' ' + w.left + '% left' : tag + ' no reading');
  const say = (b) => (b.fiveH ? b.name + ' ' + win(b.fiveH, '5h') + ', ' + win(b.sevenD, '7d') : b.name + ' ' + b.room);
  const live = bars.filter((b) => b.status !== 'retired' && (b.fiveH ? b.fiveH.left !== null || b.sevenD.left !== null : b.room !== null));
  const retired = bars.filter((b) => b.status === 'retired').map((b) => b.name);
  let line = live.length ? 'Room left: ' + live.map(say).join('; ') : 'Seat room unknown: no seat printed a reading';
  if (retired.length) line += '. Retired: ' + retired.join(', ');
  return { line, bars };
}
