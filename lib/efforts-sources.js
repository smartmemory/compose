/**
 * efforts-sources.js — COMP-EFFORTS-MODEL-1: read the sources the efforts model is built from, each failing alone.
 *
 * Every path comes from the caller (opsRoot, targetRoot, stratumRoot, claimsDir, ownerQueueFile); no request input
 * reaches a path. Read-only: nothing here writes a file. Every file read goes through one cache keyed by the file's
 * mtime and size, so a call with no source change reads no file again (\`cache.reads\` counts real reads).
 * A source that fails is named in \`sources\` with why and logged once as a WARNING; it is never shown as 0 or [].
 * One that nobody ever had (\`absent(name, path)\`, the caller's rule) is {ok: true, absent: true}: not a failure.
 */
import { resolveProjectFile } from '../server/project-files.js';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import YAML from 'yaml';
import { DEFAULTS, activeUnits, releasePairs } from './efforts.js';
import { jobReading, readPrograms } from './job-life.js';
import { titleFromBrief } from './unit-index.js';
import { decisionQuestions } from './decision-questions.js';
import { readOpenQueuePanel } from './owner-gates.js';
import { sgtDay } from './ledger-records.js';
import { readFeatureDepends, readRoadmapRecords, readStamps, readUnitRecords, resolveDependsCite, resolveFeatureCite, resolveStampCite } from './efforts-links-sources.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
const DAY_MS = 86_400_000;
export const WAVE_SCAN_TTL_MS = 10 * 60_000; // full rescan of units/*/wave.stratum.yaml at most this often
const REPORT_RE = /^report([-._][A-Za-z0-9._-]*)?\.md$/;
const SOURCE_NAMES = ['ledger', 'waves', 'stratum', 'verdicts', 'asks', 'seats', 'blocks', 'roadmap', 'stamps'];

// ---- 2. The cache -----------------------------------------------------------------------------------------------------
/** One cache per server (or test). \`reads\` counts real file reads and directory listings, never stats. */
export function createSourceFileCache() {
  const files = new Map(); const dirs = new Map(); const memos = new Map();
  const cache = {
    reads: 0,
    stat(path) { try { const s = statSync(path); return { mtimeMs: s.mtimeMs, size: s.size, dir: s.isDirectory() }; } catch { return null; } },
    text(path) {
      const s = statSync(path);
      const hit = files.get(path);
      if (hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size) return hit.text;
      cache.reads += 1;
      const text = readFileSync(path, 'utf8');
      files.set(path, { mtimeMs: s.mtimeMs, size: s.size, text });
      return text;
    },
    list(dir) {
      const s = statSync(dir);
      const hit = dirs.get(dir);
      if (hit && hit.mtimeMs === s.mtimeMs) return hit.names;
      cache.reads += 1;
      const names = readdirSync(dir);
      dirs.set(dir, { mtimeMs: s.mtimeMs, names });
      return names;
    },
    /** fn() runs again only when one of the stat keys of \`paths\` changed. */
    memo(key, paths, fn) {
      const k = paths.map((p) => { const s = cache.stat(p); return s ? s.mtimeMs + ':' + s.size : 'none'; }).join('|');
      const hit = memos.get(key);
      if (hit && hit.k === k) return hit.v;
      cache.reads += 1;
      const v = fn();
      memos.set(key, { k, v });
      return v;
    },
    memos,
  };
  return cache;
}

// ---- 3. Small readers -------------------------------------------------------------------------------------------------
const safeJson = (text, what) => { try { return JSON.parse(text); } catch (e) { throw new Error(what + ' is not JSON (' + e.message + ')'); } };
const why = (e) => String(e?.code ?? e?.message ?? e).slice(0, 200);
/** A read failure in words a reader can act on: no error code, no path (the WARNING keeps both). */
const FAULT_WORDS = { ENOENT: 'the file is missing', EACCES: 'no permission to read it', EPERM: 'no permission to read it', EISDIR: 'a folder stands in its place' };
const inWords = (code) => FAULT_WORDS[code] ?? 'the file is damaged';

/** The wave's name: its file's first comment line after "Wave <id>:", else null. */
export function waveNameOf(text, id) {
  const first = (/^#\s*(.+)$/m.exec(text) ?? [])[1];
  if (!first) return null;
  const m = new RegExp('^Wave\\s+' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*:\\s*(.+)$').exec(first.trim());
  const name = (m ? m[1] : first).trim().replace(/\.$/, '');
  return name || null;
}

/** Steps of the entry flow, in file order: {id, unit, after}. */
export function waveStepsOf(doc) {
  const flows = doc?.flows ?? {};
  const entry = flows.entry && flows[flows.entry] ? flows[flows.entry] : Object.values(flows).find((f) => f && Array.isArray(f.steps));
  return (entry?.steps ?? []).filter((s) => s && typeof s.id === 'string').map((s) => ({
    id: s.id, unit: (/\bunit=([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(String(s.do ?? '')) ?? [])[1] ?? null,
    after: Array.isArray(s.after) ? s.after.map(String) : [],
  }));
}

/** The last VERDICT line of a report and its 1-based line number, or null. */
export function lastVerdict(text) {
  const lines = String(text).split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) if (/^VERDICT:/.test(lines[i].trim())) return { line: lines[i].trim(), lineNo: i + 1 };
  return null;
}

/** work-map.md table rows: {key, name, standing, lineNo}. */
export function workMapRows(text) {
  const out = [];
  let inBlocks = false;
  String(text).split('\n').forEach((l, i) => {
    const cells = l.split('|').map((c) => c.trim());
    if (!l.trim().startsWith('|')) { inBlocks = false; return; }
    if (cells[1] === '#' ) { inBlocks = cells[2] === 'Block' && cells[3] === 'Standing'; return; }
    if (!inBlocks || cells.length < 5 || !/^[A-Za-z0-9]+$/.test(cells[1])) return;
    out.push({ key: cells[1], name: cells[2].replace(/\s*\(.*$/, '').trim() || cells[2], standing: cells[3], lineNo: i + 1 });
  });
  return out;
}

// ---- 4. Source readers ----------------------------------------------------------------------------------------------
function readLedger(cache, targetRoot, fromMs) {
  const dir = join(targetRoot, '.compose', 'data', 'ledger-records');
  const lo = sgtDay(fromMs);
  const days = cache.list(dir).map((f) => (/^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f) ?? [])[1]).filter((d) => d && d >= lo).sort();
  const rows = [];
  for (const d of days) {
    for (const l of cache.text(join(dir, d + '.jsonl')).split('\n')) {
      if (!l.trim()) continue;
      let r; try { r = JSON.parse(l); } catch { continue; }
      if (r && typeof r.id === 'string' && typeof r.text === 'string' && Date.parse(r.at) >= fromMs) rows.push({ id: r.id, day: r.day ?? d, at: r.at, by: r.by ?? null, text: r.text });
    }
  }
  return rows;
}

function briefTitle(cache, unitsDir, unit) {
  if (!unit) return null;
  try { return titleFromBrief(cache.text(join(unitsDir, unit, 'brief.md')), unit) || null; } catch { return null; }
}

function waveFiles(cache, unitsDir, now, state) {
  const dirStat = cache.stat(unitsDir);
  if (!state.scan || state.scan.mtimeMs !== dirStat?.mtimeMs || now - state.scan.at > WAVE_SCAN_TTL_MS) {
    const ids = cache.list(unitsDir).filter((n) => cache.stat(join(unitsDir, n, 'wave.stratum.yaml')));
    state.scan = { mtimeMs: dirStat?.mtimeMs, at: now, ids };
  }
  return state.scan.ids;
}

/** One wave claims file and the Stratum run it names, with no time window: each side that cannot be read says why. */
export function readClaimedRun(cache, { claimsDir, stratumRoot, name }) {
  const fallbackId = basename(name, '.json');
  let claims;
  try { claims = safeJson(cache.text(join(claimsDir, name)), name); } catch (e) { return { id: fallbackId, claims: null, claimsError: why(e), flow: null, flowError: null, flowMs: null }; }
  const id = typeof claims.wave === 'string' ? claims.wave : fallbackId;
  const runId = typeof claims.run_id === 'string' && /^[\w-]+$/.test(claims.run_id) ? claims.run_id : null;
  if (!runId) return { id, claims, claimsError: null, flow: null, flowError: 'claims record names no run id', flowMs: null };
  const file = join(stratumRoot, runId + '.json');
  let flow = null; let flowError = null;
  try { flow = safeJson(cache.text(file), 'flow ' + runId); } catch (e) { flowError = why(e); }
  return { id, claims, claimsError: null, flow, flowError, flowMs: cache.stat(file)?.mtimeMs ?? null };
}

const realFolder = (path) => { try { return realpathSync(path); } catch { return resolve(path); } };

/** How the job of a taken, unfinished step came to its end, as `{jobEnd}` (lib/job-life.js `endOfClaim`): a claim alone does not say that work runs. */
function stepEnd(w, step, unitsDir, ended) {
  const issued = w.flow?.steps?.[step.id]; const claim = w.claims?.claims?.[step.id];
  if (!claim || !['ready', 'running'].includes(issued?.status)) return {};
  return { jobEnd: ended(step.unit ?? step.id, (jobs) => jobs.endOfClaim(unitsDir, step.unit, claim, issued)) };
}

function readWaves(cache, { unitsDir, claimsDir, stratumRoot, fromMs, now, state, warn, notes, named, absent, ended }) {
  const picked = new Map(); // id -> {claims, claimsError, flow, flowError}
  let claimNames = [];
  try { claimNames = cache.list(claimsDir).filter((n) => n.endsWith('.json')); } catch (e) { if (!absent('claims', claimsDir)) notes.claims.push('wave claims folder unreadable (' + why(e) + ')'); }
  for (const n of claimNames) {
    const p = join(claimsDir, n);
    const { id, claims, claimsError, flow, flowError, flowMs } = readClaimedRun(cache, { claimsDir, stratumRoot, name: n });
    if (claimsError) { picked.set(id, { claimsError }); continue; }
    // The claims folder belongs to the person, not to a project: a wave whose file lies in other operations is not ours.
    if (isAbsolute(String(claims.wave_file ?? '')) && realFolder(dirname(claims.wave_file)) !== realFolder(join(unitsDir, id))) continue;
    // A claims record counts while its claims, its run or its wave file moved inside the window: a run left "running"
    // for weeks with nothing moving is not current work (default by COMP-EFFORTS-MODEL-1 author, not owner-set).
    const fileMs = cache.stat(join(unitsDir, id, 'wave.stratum.yaml'))?.mtimeMs ?? 0;
    if (Math.max(cache.stat(p)?.mtimeMs ?? 0, flowMs ?? 0) >= fromMs || (fileMs >= fromMs && named(id))) picked.set(id, { claims, flow, flowError });
  }
  for (const id of absent('verdicts', unitsDir) ? [] : waveFiles(cache, unitsDir, now, state)) {
    if (picked.has(id)) continue;
    const s = cache.stat(join(unitsDir, id, 'wave.stratum.yaml'));
    // A wave file's mtime alone is not enough (sweeps touch old files): the window's ledger must name the wave too.
    if (s && s.mtimeMs >= fromMs && named(id)) picked.set(id, { claims: null, flow: null, flowError: null });
  }
  const waves = [];
  for (const [id, w] of picked) {
    const file = join(unitsDir, id, 'wave.stratum.yaml');
    let text; let doc;
    try { text = cache.text(file); doc = YAML.parse(text); } catch (e) {
      notes.waves.push(id + ' wave file unreadable (' + why(e) + ')');
      warn('[efforts] WARNING ' + id + ': wave file unreadable (' + why(e) + '): its steps are unknown');
      continue;
    }
    if (w.flowError) {
      notes.stratum.push(id + ' run unreadable (' + w.flowError + ')');
      warn('[efforts] WARNING ' + id + ': Stratum run unreadable (' + w.flowError + '): its step states are unknown');
    }
    if (w.claimsError) notes.claims.push(id + ' claims unreadable (' + w.claimsError + ')');
    const retired = /^#\s*(SUPERSEDED|FOLDED|KILLED|RETIRED)\b[^\n]*/m.exec(text);
    if (retired && retired.index === text.search(/^#/m)) { notes.retired.push({ id, name: retired[0].replace(/^#\s*/, '').slice(0, 200) }); continue; }
    const steps = waveStepsOf(doc).map((s) => ({ ...s, title: briefTitle(cache, unitsDir, s.unit), ...(s.unit && !cache.stat(join(unitsDir, s.unit)) && { gone: true }), ...stepEnd(w, s, unitsDir, ended) }));
    waves.push({ id, name: waveNameOf(text, id) ?? null, mtimeMs: cache.stat(file)?.mtimeMs, steps, claims: w.claims, claimsError: w.claimsError ?? null, flow: w.flow, flowError: w.flowError });
  }
  for (const w of waves) if (!w.name) w.name = w.id.toLowerCase().replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return waves;
}

function unitVerdict(cache, unitsDir, id, fromMs) {
  const dir = join(unitsDir, id);
  const reps = cache.list(dir).filter((n) => REPORT_RE.test(n)).map((n) => ({ n, s: cache.stat(join(dir, n)) }))
    .filter((r) => r.s && (fromMs === null || r.s.mtimeMs >= fromMs)).sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
  const out = [];
  for (const r of reps) {
    const v = lastVerdict(cache.text(join(dir, r.n)));
    if (v) out.push({ unit: id, file: r.n, line: v.line, lineNo: v.lineNo, mtimeMs: r.s.mtimeMs });
  }
  return out;
}

function readReleases(cache, unitsDir, allIds, fromMs, named) {
  const rel = allIds.filter((n) => /^REL-/.test(n)).sort();
  const parents = rel.filter((n) => !rel.some((p) => p !== n && n.startsWith(p + '-')));
  const out = [];
  for (const p of parents) {
    const subIds = rel.filter((n) => n.startsWith(p + '-'));
    if (![p, ...subIds].some(named)) continue; // report mtimes alone are not enough: the window's ledger must name it
    // Only VERDICT lines that carry repo=value pairs make a release (rule 2); a release report with none is not one.
    const reports = [p, ...subIds].flatMap((u) => unitVerdict(cache, unitsDir, u, fromMs)).filter((r) => releasePairs(r.line).length);
    if (reports.length) out.push({ id: p, subIds, reports, title: briefTitle(cache, unitsDir, p) });
  }
  return out;
}

function readBlocks(cache, opsRoot) {
  const blocks = safeJson(cache.text(join(opsRoot, 'status', 'work-map.blocks.json')), 'work-map.blocks.json');
  const rows = workMapRows(cache.text(join(opsRoot, 'status', 'work-map.md')));
  const blockNames = Object.fromEntries(rows.map((r) => [r.key, r.name]));
  const parked = rows.filter((r) => /^(PARKED|HELD)\b/i.test(r.standing)).map((r) => ({ key: r.key, name: r.name, lineNo: r.lineNo }));
  return { blocks, blockNames, parked, rows };
}

/**
 * The open asks, from the owner queue and the project's own decision records. A file that broke, or that went missing after
 * it was read, is a note in `notes.asks` (the reading is incomplete). A decision records file nobody ever saw is `absent`:
 * said as such, never as "none open" and never as a failure. The same goes for a queue on a machine without that setup.
 */
function readAsks(cache, { ownerQueueFile, ownerQueueExpected, targetRoot, now, warn, notes, seen, writer }) {
  let queue = [];
  let records = [];
  let absent = false;
  if (ownerQueueFile && !ownerQueueExpected && !seen.has(ownerQueueFile) && !existsSync(ownerQueueFile)) {
    absent = true; // no such setup here: only the project's own records count
  } else if (ownerQueueFile) {
    const panel = cache.memo('owner-queue:' + ownerQueueFile, [ownerQueueFile], () => readOpenQueuePanel({ file: ownerQueueFile, now, warn }));
    if (panel.value) {
      seen.add(ownerQueueFile);
      if (panel.warnings) notes.asks.push('owner queue partly unreadable');
      queue = panel.value;
    } else notes.asks.push('owner queue unreadable (' + inWords(/\((E[A-Z]+)\)$/.exec(panel.error)?.[1]) + ')');
  } else notes.asks.push('no owner queue path');
  const recFile = join(targetRoot, '.compose', 'data', 'records.json');
  try {
    const store = cache.memo('records:' + recFile, [recFile], () => safeJson(readFileSync(recFile, 'utf8'), 'records.json'));
    if (!Array.isArray(store?.records)) throw new Error('records.json holds no record list');
    seen.add(recFile);
    absent = false;
    records = store.records;
  } catch (e) {
    if (e?.code === 'ENOENT' && !seen.has(recFile)) absent = true;
    else {
      notes.asks.push('decision records unreadable (' + inWords(e?.code) + ')');
      warn('[efforts] WARNING records store unreadable (' + why(e) + '): asks opened there are missing');
    }
  }
  return { asks: decisionQuestions(queue, records, writer), absent: absent && !hasAnsweredApproval(cache, targetRoot, warn, notes, seen) };
}

/** An answered approval is a decision on record (History lists it), so such a project is never said to have none. */
function hasAnsweredApproval(cache, targetRoot, warn, notes, seen) {
  const file = join(targetRoot, '.compose', 'data', 'vision-state.json');
  try {
    const answered = cache.memo('approvals:' + file, [file], () => {
      const state = safeJson(readFileSync(file, 'utf8'), 'vision-state.json');
      if (!Array.isArray(state?.gates)) throw Error('No approval list');
      return state.gates.some((gate) => gate?.status === 'resolved');
    });
    seen.add(file);
    return answered;
  } catch (e) {
    if (e?.code === 'ENOENT' && !seen.has(file)) return false;
    notes.asks.push('approval history unreadable (' + inWords(e?.code) + ')');
    warn('[efforts] WARNING approval history incomplete. Check the project approvals.');
    return false;
  }
}

/** One seat row (server/usage-routes.js seatRows) -> what the model keeps: both windows, labelled, and its status. */
export function seatOf(s) {
  const left = (w) => validUsage(w?.used_pct) ? Math.round(100 - w.used_pct) : null;
  const win = (w) => ({
    left: left(w), resetsAt: w?.idle ? null : typeof w?.resets_at === 'string' ? w.resets_at : null,
    ...(w && Object.hasOwn(w,'observed_at') ? { observedAt:w.observed_at, old:w.old === true } : {}),
    ...(w?.status && w.status !== 'ok' ? { issue:w.status } : {}),
    ...(w?.idle ? { idle:true } : {}),
    ...(w?.source ? {source: w.source} : {}),
    ...(w?.clock_skew ? { issue: 'clock skew' } : {}),
    ...(w?.wall ? { issue: 'rate limited' } : {}),
    ...(w?.stream ? { stream: {
      left: left(w.stream), observedAt: w.stream.observed_at, resetsAt: w.stream.resets_at, source: w.stream.source,
      disagrees: w.stream.used_pct !== w.used_pct || w.stream.resets_at !== w.resets_at,
    }} : {}),
  });
  let status = 'active'; let statusWhy;
  if (s?.retired === true || s?.retire_state === 'retired') status = 'retired';
  else if (s?.reserved === true) { status = 'uncertain'; statusWhy = 'Reserved by the launcher'; }
  else if (typeof s?.retire_state === 'string' && s.retire_state) { status = 'uncertain'; statusWhy = 'the usage reader says retire state ' + s.retire_state; }
  else if (typeof s?.status === 'string' && s.status !== 'ok') { status = 'uncertain'; statusWhy = 'the usage reader says ' + s.status; }
  const out = { id: String(s?.id ?? s?.label ?? ''), label: s?.label ?? s?.id, room: seatRoom(s), fiveH: win(s?.five_h), sevenD: win(s?.seven_d), status };
  if (typeof s?.vendor === 'string' && s.vendor.trim()) out.vendor = s.vendor.trim();
  if (statusWhy) out.statusWhy = statusWhy;
  return out;
}

const validUsage = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
function seatRoom(s) {
  const used = [s?.five_h?.used_pct, s?.seven_d?.used_pct].filter(validUsage);
  return used.length ? Math.max(0, Math.round(100 - Math.max(...used))) : null;
}

// ---- 5. Public API ----------------------------------------------------------------------------------------------------
/**
 * Read every source. Returns the \`src\` that buildEfforts() takes. \`loadSeats\` is async () => {seats: [...]} (readSeats).
 */
export async function readEffortsSources({ opsRoot, targetRoot, stratumRoot, claimsDir, ownerQueueFile, ownerQueueExpected = true, answerWriter = true, recordsFile = null, featuresDir = null, now = Date.now(), since = null, settings = {}, cache = createSourceFileCache(), loadSeats = null, warn = console.warn, state = {}, absent = () => false, jobsDir = null, programs = readPrograms }) {
  const conf = { ...DEFAULTS, ...settings };
  const fromMs = now - conf.window_days * DAY_MS;
  const unitsDir = join(opsRoot, 'units');
  const sources = {};
  const notes = { waves: [], stratum: [], claims: [], asks: [], retired: [] };
  const run = (name, fn, fallback, ...paths) => {
    if (paths.length && paths.map((path) => absent(name, path)).every(Boolean)) { sources[name] = { ok: true, absent: true }; return fallback; }
    try { const v = fn(); sources[name] = { ok: true }; return v; } catch (e) {
      sources[name] = { ok: false, why: why(e) };
      warn('[efforts] WARNING ' + name + ' unreadable (' + why(e) + '): what it would show is missing, not zero');
      return fallback;
    }
  };
  const ledger = run('ledger', () => readLedger(cache, targetRoot, fromMs), [], join(targetRoot, '.compose', 'data', 'ledger-records'));
  const allIds = run('verdicts', () => cache.list(unitsDir), [], unitsDir);
  const namedIds = new Set();
  const named = (id) => {
    if (!namedIds.size && ledger.length) for (const r of ledger) for (const t of String(r.text).match(/[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)+/g) ?? []) namedIds.add(t);
    return namedIds.has(id);
  };
  const jobs = jobReading({ jobsDir, programs });
  const told = new Set();
  /** The end of a job, or null with one WARNING when it cannot be read: that is never read as an end. */
  const ended = (id, ask) => {
    try { return ask(jobs); } catch (e) {
      const words = e?.code === 'NO_PROGRAMS' ? e.message + ', so a job that died is not seen' : id + ': a job record is unreadable (' + why(e) + '), so its end is not known';
      if (!told.has(words)) warn('[efforts] WARNING ' + words);
      told.add(words);
      return null;
    }
  };
  const waves = run('waves', () => readWaves(cache, { unitsDir, claimsDir, stratumRoot, fromMs, now, state, warn, notes, named, absent, ended }), [], unitsDir, claimsDir);
  if (sources.waves.ok && (notes.waves.length || notes.claims.length)) sources.waves = { ok: false, why: [...notes.waves, ...notes.claims].join('; ') };
  sources.stratum = notes.stratum.length ? { ok: false, why: notes.stratum.join('; ') } : { ok: true };
  const releases = sources.verdicts.ok && !sources.verdicts.absent ? run('verdicts', () => readReleases(cache, unitsDir, allIds, fromMs, named), []) : [];
  const b = run('blocks', () => readBlocks(cache, opsRoot), { blocks: {}, blockNames: {}, parked: [], rows: [] }, join(opsRoot, 'status', 'work-map.md'), join(opsRoot, 'status', 'work-map.blocks.json'));
  // Rule 3: other units named in the window's ledger rows, skipping those already in a wave or a release.
  const taken = new Set([...waves.flatMap((w) => [w.id, ...w.steps.map((s) => s.unit)]), ...releases.flatMap((r) => [r.id, ...r.subIds])]);
  const ids = new Set(allIds);
  const units = [];
  for (const id of activeUnits(ledger, ids)) {
    if (taken.has(id) || /^REL-/.test(id) || cache.stat(join(unitsDir, id, 'wave.stratum.yaml'))) continue;
    let verdict = null; let verdictError = null;
    try { verdict = unitVerdict(cache, unitsDir, id, null)[0] ?? null; } catch (e) {
      verdictError = why(e);
      warn('[efforts] WARNING ' + id + ': report unreadable (' + verdictError + '): its state is unknown');
    }
    const jobEnd = verdict || verdictError ? null : ended(id, (j) => j.endOf(join(unitsDir, id), id, 0));
    units.push({ id, title: briefTitle(cache, unitsDir, id), verdict, ...(verdictError ? { verdictError } : {}), ...(jobEnd ? { jobEnd } : {}) });
  }
  units.sort((x, y) => x.id.localeCompare(y.id));
  let asks = [];
  try {
    const a = readAsks(cache, { ownerQueueFile, ownerQueueExpected, targetRoot, now, warn, notes, writer: answerWriter, seen: (state.asksSeen ??= new Set()) });
    asks = a.asks;
    sources.asks = notes.asks.length ? { ok: false, why: notes.asks.join('; ') } : { ok: true, ...(a.absent ? { absent: true } : {}) };
  } catch (e) { sources.asks = { ok: false, why: why(e) }; warn('[efforts] WARNING asks unreadable (' + why(e) + '): open choices are unknown, not zero'); }
  let seats = null;
  if (!loadSeats) sources.seats = { ok: false, why: 'no seat reader configured' };
  else {
    try {
      const doc = await loadSeats();
      seats = (doc?.seats ?? []).map(seatOf);
      sources.seats = { ok: true };
    } catch (e) {
      if (absent('seats', null)) sources.seats = { ok: true, absent: true };
      else { sources.seats = { ok: false, why: why(e) }; warn('[efforts] WARNING seats unreadable (' + why(e) + '): seat room is unknown'); }
    }
  }
  const links = readLinkSources(cache, { recordsFile, featuresDir, opsRoot, run, sources, warn });
  const unitRecords = readUnitRecords(cache, unitsDir, [...waves.flatMap((w) => w.steps.map((s) => s.unit)), ...releases.flatMap((r) => [r.id, ...r.subIds]), ...units.map((u) => u.id)].filter(Boolean), warn);
  for (const n of SOURCE_NAMES) sources[n] ??= { ok: false, why: 'not read' };
  return { now, since, settings: conf, sources, waves, releases, units, blocks: b.blocks, blockNames: b.blockNames, mapRows: sources.blocks.ok ? b.rows : null, ledger, asks, unitIds: allIds, ...links, unitRecords, parked: [...b.parked, ...notes.retired.map((r) => ({ key: null, wave: r.id, name: r.name }))], seats };
}

/** COMP-OVERVIEW-1: roadmap records, their legacy dependency lists, and lane stamps, each failing alone. */
function readLinkSources(cache, { recordsFile, featuresDir, opsRoot, run, sources, warn }) {
  const roadmap = recordsFile ? run('roadmap', () => readRoadmapRecords(cache, recordsFile), null, recordsFile) : null;
  if (!recordsFile) sources.roadmap = { ok: false, why: 'no roadmap records file configured' };
  let featureDeps = null;
  if (roadmap && featuresDir) {
    try { featureDeps = readFeatureDepends(cache, featuresDir, roadmap.features.keys()); } catch (e) {
      warn('[efforts] WARNING feature.json dependency lists unreadable (' + why(e) + '): only roadmap depends_on links show');
      sources.roadmap = { ok: false, why: 'feature.json dependency lists unreadable (' + why(e) + ')' };
    }
  }
  const st = run('stamps', () => readStamps(cache, join(opsRoot, 'queues')), null, join(opsRoot, 'queues'));
  if (st?.bad.length) {
    sources.stamps = { ok: false, why: 'unreadable queue files: ' + st.bad.join('; ') };
    warn('[efforts] WARNING lane stamps partly unreadable (' + st.bad.join('; ') + '): their waits are missing');
  }
  return { roadmap, featureDeps, stamps: st ? st.byId : null };
}

// ---- 6. Cites --------------------------------------------------------------------------------------------------------
export const CITE_RE = /^(ledger):(\d{4}-\d{2}-\d{2}):([A-Za-z0-9]{1,64})$|^(verdict):([A-Za-z0-9][A-Za-z0-9._-]{0,159})\/([A-Za-z0-9._-]{1,120}\.md):(\d{1,6})$|^(wave):([A-Za-z0-9][A-Za-z0-9._-]{0,159})#([A-Za-z0-9_-]{1,80})$|^(ask|project-ask):([A-Za-z0-9][A-Za-z0-9:._/-]{0,199})$|^(seat):([^\s]{1,80})$|^(map):([A-Za-z0-9]{1,8})$|^(feature):([A-Z][A-Z0-9.-]{0,158}[A-Z0-9])(?:#(depends_on):([A-Z][A-Z0-9.-]{0,158}[A-Z0-9])@(roadmap|feature\.json|links))?$|^(stamp):([A-Za-z0-9][A-Za-z0-9._-]{0,159})$/;

/**
 * A cite -> {cite, text, path, line}, or {error, status}. Only the fixed file kinds a cite names are opened, under the
 * caller's roots; ids are checked by pattern first so no input can reach another path. Read-only.
 */
export function resolveCite(cite, { opsRoot, targetRoot, ownerQueueFile, recordsFile = null, recordsRoot = targetRoot, featuresDir = null, cache = createSourceFileCache(), seats = null }) {
  const m = CITE_RE.exec(String(cite ?? ''));
  if (!m) return { status: 400, error: 'not a cite' };
  const out = (path, line, text, extra = {}) => ({ cite, text: String(text).slice(0, 2000), path, line, ...extra });
  const notFound = (what) => ({ status: 404, error: what + ' not found' });
  try {
    if (m[1]) {
      const path = join(targetRoot, '.compose', 'data', 'ledger-records', m[2] + '.jsonl');
      const lines = cache.text(path).split('\n');
      const i = lines.findIndex((l) => l.includes('"' + m[3] + '"') && (() => { try { return JSON.parse(l).id === m[3]; } catch { return false; } })());
      if (i < 0) return notFound('ledger row');
      const r = JSON.parse(lines[i]);
      return out(path, i + 1, r.line ?? r.text);
    }
    if (m[4]) {
      if (m[5].includes('..') || !REPORT_RE.test(m[6]) && !/^(brief|review|verdict|real-use-notes)([-._][A-Za-z0-9._-]*)?\.md$/.test(m[6])) return { status: 400, error: 'not a report file' };
      const path = join(opsRoot, 'units', m[5], m[6]);
      resolveProjectFile(join(opsRoot, 'units'), join(m[5], m[6]), false); // throws for a link that leads out
      const n = Number(m[7]);
      const lines = cache.text(path).split('\n');
      if (n < 1 || n > lines.length) return notFound('line');
      return out(path, n, lines[n - 1]);
    }
    if (m[8]) {
      if (m[9].includes('..')) return { status: 400, error: 'bad wave id' };
      const path = join(opsRoot, 'units', m[9], 'wave.stratum.yaml');
      resolveProjectFile(join(opsRoot, 'units'), join(m[9], 'wave.stratum.yaml'), false);
      const lines = cache.text(path).split('\n');
      if (m[10] === 'file') return out(path, 1, lines[0]);
      const i = lines.findIndex((l) => new RegExp('^\\s*-\\s*id:\\s*["\']?' + m[10] + '["\']?\\s*$').test(l));
      if (i < 0) return notFound('wave step');
      return out(path, i + 1, lines.slice(i, i + 3).join('\n'));
    }
    if (m[11]) {
      const id = m[12];
      if (m[11] === 'ask' && ownerQueueFile) {
        const lines = cache.text(ownerQueueFile).split('\n');
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          if (!lines[i].includes(id)) continue;
          let r; try { r = JSON.parse(lines[i]); } catch { continue; }
          if (String(r?.id) === id) return out(ownerQueueFile, i + 1, r.text ?? id);
        }
      }
      const recFile = join(targetRoot, '.compose', 'data', 'records.json');
      const r = (safeJson(cache.text(recFile), 'records.json').records ?? []).find((x) => x?.id === id && x.kind === 'ask');
      return r ? out(recFile, null, r.title ?? r.text ?? id) : notFound('ask');
    }
    if (m[13]) {
      const s = (seats ?? []).find((x) => x.label === m[14]);
      return s ? out(null, null, s.label + ' room ' + (s.room ?? 'unknown')) : notFound('seat');
    }
    if (m[17]) {
      const opts = { cache, recordsFile, recordsRoot, featuresDir };
      const hit = m[19] ? resolveDependsCite(m[18], m[20], m[21], opts) : resolveFeatureCite(m[18], opts);
      // drift with no source left that states it: an explicit "unavailable", never a wrong line
      if (hit.unavailable) return { status: 404, error: 'unavailable: ' + hit.why, unavailable: true };
      return out(hit.path, hit.line, hit.text, { provenance: hit.provenance ?? null, note: hit.note ?? null });
    }
    if (m[22]) {
      const hit = resolveStampCite(m[23], { cache, queuesDir: join(opsRoot, 'queues') });
      return hit ? out(hit.path, hit.line, hit.text) : notFound('stamp row');
    }
    const path = join(opsRoot, 'status', 'work-map.md');
    const row = workMapRows(cache.text(path)).find((r) => r.key === m[16]);
    return row ? out(path, row.lineNo, row.name + ' — ' + row.standing) : notFound('work-map row');
  } catch (e) {
    return { status: 404, error: 'source unreadable (' + why(e) + ')' };
  }
}
