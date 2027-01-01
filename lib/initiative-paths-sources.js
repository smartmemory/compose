/**
 * initiative-paths-sources.js (COMP-INITIATIVE-PATHS, plan shape 2): everything the initiative calculation reads.
 *
 * The config comes first: the workspace's own `.compose/initiative-graph.json`, else the ops graph when the workspace is
 * one of the repos that graph names (compared as resolved paths, never by name). Then the roadmap records of each
 * configured source (its git refs in order, then the working tree), the build plans, the named jobs and the briefs.
 * Read-only: no fetch, no lock, no write. A source that fails lands in `warnings` with what is lost because of it.
 */
import { createHash } from 'node:crypto';
import { gitFile, gitSpawn } from './git-process.js';
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { briefFiles } from './file-scope.js';
import { createSourceFileCache, readClaimedRun } from './efforts-sources.js';
import { takenStepWords, JOB_END_WORDS } from './job-end-words.js';
import { jobReading, readPrograms } from './job-life.js';
import { holdsReader } from './initiative-paths-holds.js';
import { settleCopies } from './initiative-paths-copies.js';
import { copiesText, ownershipOf, planRoot, sourceLabels } from './initiative-paths-ownership.js';

// ---- 1. Constants ---------------------------------------------------------------------------------------------------
export const PROJECT_CONFIG = '.compose/initiative-graph.json';
export const OPS_CONFIG = 'status/initiative-graph.json';
export const SETUP_TEXT = 'Add ' + PROJECT_CONFIG + ' to this workspace with its sources (name, repo, refs) and trees (name, roots, targets).';
const OPS_PREFIX_RULE_FILE = 'claude/scripts/initiative_lanes.py'; // the reader this adapter follows states its own rule
const GIT_MAX_BYTES = 256 * 1024 * 1024;
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REF_RE = /^[A-Za-z0-9_][A-Za-z0-9_./@{}^~-]*$/;
const UNIT_RE = /\bunit=([A-Z0-9][A-Z0-9._-]*)\s+brief=(\S+)/;
const DONE_STATES = new Set(['succeeded', 'skipped']);
const DEFAULT_REFS = ['origin/main'];
const COMMITS_KEPT = 12; // parsed ref listings held in memory, oldest dropped first

// ---- 2. Small helpers -----------------------------------------------------------------------------------------------
const why = (e) => String(e?.code ?? e?.message ?? e).split('\n')[0].slice(0, 200);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const list = (v) => (Array.isArray(v) ? v : []);
const real = (p) => { try { return realpathSync(p); } catch { return null; } };
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function expandHome(path, env) {
  return path === '~' || path.startsWith('~/') ? join(env.HOME || homedir(), path.slice(1)) : path;
}

/** Warnings gathered for the page and written to the log once per distinct text. */
function warner(log, said) {
  const rows = [];
  return {
    rows,
    lossy: false, // true once something could not be read; a note about two readable sources leaves it alone
    note(source, what, lost) {
      rows.push({ source, what, lost });
      const text = '[initiative-paths] WARNING ' + source + ': ' + what + '. ' + lost;
      if (!said.has(text)) { said.add(text); log(text); }
    },
    add(source, what, lost) { this.lossy = true; this.note(source, what, lost); },
  };
}

function git(repo, args, { input = null } = {}) {
  const full = ['--no-optional-locks', '-C', repo, ...args];
  if (input == null) {
    return new Promise((done, fail) => {
      gitFile(full, { maxBuffer: GIT_MAX_BYTES }, (e, out, err) => (e ? fail(new Error((err || e.message).trim().split('\n')[0])) : done(out)));
    });
  }
  return new Promise((done, fail) => {
    const p = gitSpawn(full, { stdio: ['pipe', 'pipe', 'ignore'] });
    const chunks = [];
    p.stdout.on('data', (c) => chunks.push(c));
    p.on('error', fail);
    p.stdin.on('error', () => {}); // a git that ended early is reported by its exit code below
    p.on('close', (code) => (code === 0 ? done(Buffer.concat(chunks)) : fail(new Error('git ' + args[0] + ' exit ' + code))));
    p.stdin.end(input);
  });
}

// ---- 3. Which config ------------------------------------------------------------------------------------------------
/** What is wrong with a config, in plain words; [] = usable. A valid config may hold no trees. */
export function configProblems(cfg) {
  if (!isObject(cfg)) return ['the file is not a JSON object'];
  const out = [];
  if (!Array.isArray(cfg.sources) || !cfg.sources.length) out.push('"sources" needs at least one source');
  for (const [i, s] of list(cfg.sources).entries()) {
    if (typeof s?.name !== 'string' || typeof s?.repo !== 'string') out.push('sources[' + i + '] needs a name and a repo');
    else if (s.refs !== undefined && (!Array.isArray(s.refs) || !s.refs.every((r) => typeof r === 'string' && REF_RE.test(r)))) out.push('sources[' + i + '].refs must be git ref names');
    if (s?.features !== undefined && (typeof s.features !== 'string' || isAbsolute(s.features) || s.features.split('/').includes('..'))) out.push('sources[' + i + '].features must be a folder inside the repo');
  }
  if (!Array.isArray(cfg.trees)) out.push('"trees" must be a list');
  for (const [i, t] of list(cfg.trees).entries()) {
    if (typeof t?.name !== 'string' || !list(t?.roots).length || !t.roots.every((r) => typeof r === 'string')) out.push('trees[' + i + '] needs a name and at least one root');
    if (t?.targets !== undefined && !(Array.isArray(t.targets) && t.targets.every((x) => typeof x?.name === 'string' && typeof x?.end === 'string'))) out.push('trees[' + i + '].targets need a name and an end each');
  }
  const pairs = { pending_links: ['dependent', 'prerequisite', 'evidence'], unrecorded_prerequisites: ['dependent', 'what', 'evidence'], unproven: ['dependent', 'prerequisite', 'why'], holds: ['entry', 'what', 'quote', 'evidence'], active_work: ['entry', 'job', 'what'] };
  for (const [key, fields] of Object.entries(pairs)) {
    if (cfg[key] !== undefined && !(Array.isArray(cfg[key]) && cfg[key].every((r) => isObject(r) && fields.every((f) => typeof r[f] === 'string')))) out.push('"' + key + '" rows need ' + fields.join(', '));
  }
  if (cfg.people !== undefined && !(Array.isArray(cfg.people) && cfg.people.every((p) => typeof p === 'string' || (isObject(p) && (p.entries === undefined || (Array.isArray(p.entries) && p.entries.every((e) => typeof e === 'string'))))))) out.push('"people" must be a list of notes and rows whose entries, when given, are a list of codes');
  if (cfg.agreed_briefs !== undefined && !(isObject(cfg.agreed_briefs) && Object.values(cfg.agreed_briefs).every((a) => isObject(a) && (a.files === undefined || (Array.isArray(a.files) && a.files.every((f) => typeof f === 'string')))))) out.push('"agreed_briefs" rows need, when given, a list of file paths');
  for (const key of ['record_problems', 'repo_prefixes']) if (cfg[key] !== undefined && !(Array.isArray(cfg[key]) && cfg[key].every((x) => typeof x === 'string'))) out.push('"' + key + '" must be a list of texts');
  if (cfg.plans !== undefined && !(Array.isArray(cfg.plans) && cfg.plans.every((p) => typeof p?.wave === 'string' && (p.source === undefined || list(cfg.sources).some((s) => s?.name === p.source))))) out.push('"plans" rows need a wave and, when given, the name of one of the sources');
  return out;
}

function readConfigFile(cache, file) {
  const s = cache.stat(file);
  if (!s) return { found: false };
  const modifiedAt = iso(s.mtimeMs);
  let text;
  try { text = cache.text(file); } catch (e) { return { found: true, modifiedAt, state: 'unavailable', error: 'could not be read (' + why(e) + ')' }; }
  let cfg;
  try { cfg = JSON.parse(text); } catch (e) { return { found: true, modifiedAt, state: 'invalid', error: 'is not JSON (' + why(e) + ')' }; }
  const problems = configProblems(cfg);
  return problems.length ? { found: true, modifiedAt, state: 'invalid', error: problems.join('; ') } : { found: true, modifiedAt, cfg };
}

/** True when the workspace is one of the config's repos, or declares that repo's features folder as its own. */
function workspaceIn(cfg, { targetRoot, featuresDir, env }) {
  const [root, features] = [real(targetRoot), featuresDir ? real(featuresDir) : null];
  return cfg.sources.some((s) => {
    const repo = real(expandHome(s.repo, env));
    if (!repo) return false;
    return repo === root || (features !== null && features === real(join(repo, s.features ?? 'docs/features')));
  });
}

/** {origin, label, modifiedAt, state?, error?, cfg?, base}: the project file when present, else a matching ops file. */
export function selectConfig(cache, { targetRoot, featuresDir, opsRoot, env }) {
  const own = readConfigFile(cache, join(targetRoot, PROJECT_CONFIG));
  if (own.found) return { origin: 'project', label: PROJECT_CONFIG, base: targetRoot, ...own };
  const none = { origin: null, label: null, modifiedAt: null, state: 'unconfigured', error: null, base: targetRoot };
  if (!opsRoot) return none;
  const ops = readConfigFile(cache, join(opsRoot, OPS_CONFIG));
  if (!ops.found) return none;
  if (!ops.cfg) return { ...none, unmatched: OPS_CONFIG + ' ' + ops.error }; // it cannot say whether this workspace is in it
  return workspaceIn(ops.cfg, { targetRoot, featuresDir, env }) ? { origin: 'ops', label: OPS_CONFIG, base: opsRoot, ...ops } : none;
}

// ---- 4. Roadmap records ---------------------------------------------------------------------------------------------
/** Which list fields of a record cannot be read as links: 'depends_on' and/or 'links'. Valid items are still used (depsOf). */
export function malformedFields(rec) {
  const code = (x) => typeof x === 'string' && x.length > 0;
  const out = [];
  const deps = rec?.depends_on;
  if (deps != null && !(Array.isArray(deps) && deps.every(code))) out.push('depends_on');
  const links = rec?.links;
  if (links != null && !(Array.isArray(links) && links.every((l) => isObject(l) && (l.kind !== 'depends_on' || code(l.to_code))))) out.push('links');
  return out;
}

function parseRecord(text, code, source, warn) {
  let rec = null;
  try { rec = JSON.parse(text || ''); } catch { rec = null; }
  if (!isObject(rec)) { warn.add(source, 'unreadable feature.json for ' + code, 'That entry is left out.'); return null; }
  const bad = malformedFields(rec);
  for (const field of bad) warn.add(source, field + ' of ' + code + ' is malformed (not a list of codes)', 'Its readable links are kept; pairs that reach it are not confirmed.');
  const digest = createHash('sha256').update(text).digest('hex');
  return { code, ...rec, ...(bad.length && { _malformed: bad }), _recordDigest: digest };
}

/** Split `git cat-file --batch` output into one text per asked object, in order (null = missing). */
export function splitBatch(buffer) {
  const out = [];
  let at = 0;
  while (at < buffer.length) {
    const nl = buffer.indexOf(10, at);
    if (nl < 0) break;
    const head = buffer.toString('utf8', at, nl).split(' ');
    at = nl + 1;
    if (head[1] !== 'blob') { out.push(null); continue; }
    const size = Number(head[2]);
    out.push(buffer.toString('utf8', at, at + size));
    at += size + 1;
  }
  return out;
}

async function readRef(memo, { repo, ref, features }) {
  const [sha, committedAt] = (await git(repo, ['log', '-1', '--format=%H%x09%cI', ref, '--'])).trim().split('\t');
  if (!sha) throw new Error('ref has no commit');
  const key = [repo, sha, features].join('\u0000');
  let files = memo.get(key);
  if (!files) {
    const rows = (await git(repo, ['ls-tree', '-r', sha, '--', features])).split('\n')
      .map((l) => /^\d+ blob ([0-9a-f]+)\t(.+\/feature\.json)$/.exec(l)).filter(Boolean);
    const texts = rows.length ? splitBatch(await git(repo, ['cat-file', '--batch'], { input: rows.map((m) => m[1]).join('\n') + '\n' })) : [];
    files = rows.map((m, i) => ({ path: m[2], text: texts[i] }));
    memo.set(key, files);
    if (memo.size > COMMITS_KEPT) memo.delete(memo.keys().next().value);
  }
  return { sha, committedAt, files };
}

async function dirtyFolders(repo, features, source, warn) {
  let text;
  try { text = await git(repo, ['status', '--porcelain', '--', features]); } catch (e) {
    warn.add(source, 'local edits could not be checked (' + why(e) + ')', 'A local change to a committed record is not shown.');
    return new Set();
  }
  const depth = features.split('/').filter((p) => p && p !== '.').length; // git prints paths from the repository root
  return new Set(text.split('\n').map((l) => l.slice(3).split('/')).filter((p) => p.length > depth).map((p) => p[depth]));
}

/** A committed record whose working copy differs in a graph field keeps the committed value and names the local one. */
function noteLocal(cache, rec, file, source, warn) {
  let local;
  try { local = JSON.parse(cache.text(file)); } catch (e) { warn.add(source, 'local copy of ' + rec.code + ' unreadable (' + why(e) + ')', 'Its local edit is not shown.'); return; }
  const fields = {};
  for (const k of ['status', 'parent', 'depends_on']) if (!same(local?.[k], rec[k])) fields[k] = local?.[k] ?? null;
  if (Object.keys(fields).length) rec._local = { fields, modifiedAt: iso(cache.stat(file)?.mtimeMs) };
}

function readWorkingTree(cache, { repo, features, source, recs, dirty, warn }) {
  const base = join(repo, features);
  const state = { read: false, error: null };
  let names;
  try { names = [...cache.list(base)].sort(); } catch (e) {
    state.error = why(e);
    warn.add(source, 'working tree unreadable (' + state.error + ')', 'Entries not yet committed are left out.');
    return state;
  }
  state.read = true;
  for (const name of names) {
    const file = join(base, name, 'feature.json');
    const s = recs.has(name) && !dirty.has(name) ? null : cache.stat(file);
    if (!s || s.dir) continue;
    if (recs.has(name)) { noteLocal(cache, recs.get(name), file, source, warn); continue; }
    let text = '';
    try { text = cache.text(file); } catch { text = ''; }
    const rec = parseRecord(text, name, source, warn);
    if (rec) recs.set(name, { ...rec, _where: 'working tree only (not committed)', _path: relative(repo, file), _modifiedAt: iso(s.mtimeMs), _committedAt: null });
  }
  return state;
}

/** One configured source: its records by code, and what was read where. */
async function readSource(ctx, src) {
  const { cache, memo, env, base, warn } = ctx;
  const repo = resolve(base, expandHome(src.repo, env));
  const features = (src.features ?? 'docs/features').replace(/\/+$/, '');
  const recs = new Map();
  const refs = [];
  for (const ref of src.refs ?? DEFAULT_REFS) {
    let read;
    try { read = await readRef(memo, { repo, ref, features }); } catch (e) {
      refs.push({ ref, sha: null, committedAt: null, error: 'unreadable' });
      warn.add(src.name, 'ref ' + ref + ' unreadable (' + why(e).replaceAll(repo, src.name) + ')', 'Its records are left out.');
      continue;
    }
    refs.push({ ref, sha: read.sha, committedAt: read.committedAt, error: null });
    const where = ref.startsWith('origin/') ? ref : ref + ' (local branch, not pushed)';
    for (const f of read.files) {
      const code = f.path.split('/').at(-2);
      if (recs.has(code)) continue;
      const rec = parseRecord(f.text, code, src.name, warn);
      if (rec) recs.set(code, { ...rec, _where: where, _path: f.path, _committedAt: read.committedAt, _modifiedAt: null });
    }
  }
  const head = await git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']).then((t) => t.trim() || null, () => null);
  const dirty = head ? await dirtyFolders(repo, features, src.name, warn) : new Set();
  const tree = readWorkingTree(cache, { repo, features, source: src.name, recs, dirty, warn });
  for (const rec of recs.values()) rec._source = src.name;
  return { root: real(repo), row: { name: src.name, refs, workingTree: { ...tree, head }, records: recs.size }, recs };
}

// ---- 5. Build plans -------------------------------------------------------------------------------------------------
/** Units of a run's entry flow: Map step id -> {unit, brief, after}. Throws when the run carries no steps list. */
export function runUnits(run, base) {
  const flow = run?.spec?.flows?.[run.spec.flows.entry];
  if (!Array.isArray(flow?.steps)) throw new Error('the run has no steps list');
  const out = new Map();
  for (const step of flow.steps) {
    if (!isObject(step) || !('do' in step)) continue;
    const m = UNIT_RE.exec(String(step.do));
    const badAfter = step.after != null && !(Array.isArray(step.after) && step.after.every((d) => typeof d === 'string'));
    out.set(step.id, { unit: m ? m[1] : null, brief: m ? resolve(base, m[2]) : null, after: list(step.after).filter((d) => typeof d === 'string'), badAfter });
  }
  return out;
}

/** The plan's own words for a step: DONE, FAILED, RUNNING <job>, TAKEN <what became of its job>, READY..., WAITING ON..., else its raw status. */
export function stepState(run, id, claim, unit, endOf = () => null) {
  const status = (s) => run.steps?.[s]?.status;
  const s = status(id);
  if (DONE_STATES.has(s)) return 'DONE';
  if (s === 'failed') return 'FAILED';
  if (s === 'ready' || s === 'running') {
    const live = claim && claim.token === run.steps[id].dispatchToken && ['launching', 'launched'].includes(claim.status);
    const over = live && endOf(claim, run.steps[id]);
    if (over) return 'TAKEN, ' + takenStepWords(claim.label, over.end, over.at).text;
    return live ? ('RUNNING ' + (claim.label ?? '')).trimEnd() : 'READY (issued, not launched)';
  }
  const waiting = unit.after.filter((d) => !DONE_STATES.has(status(d)));
  return waiting.length ? 'WAITING ON ' + waiting.join(', ') : (s || 'pending').toUpperCase();
}

const noteOn = (rec, text) => { rec._notes = [...(rec._notes ?? []), text]; };

/** The step ids whose unit has a record here but whose plan is not applied to it; each is named on its record. */
function rejectedSteps(wave, units, { codes, owns, warn }) {
  const out = new Set();
  for (const [sid, u] of units) {
    if (!u.unit || !codes.has(u.unit)) continue;
    const own = owns(u.unit, { wave: wave.id, step: sid, waveFile: wave.claims.wave_file });
    if (own.use) continue;
    out.add(sid);
    const rec = codes.get(u.unit);
    noteOn(rec, own.text);
    if (!own.clear) rec._unclearPlan = wave.id;
    warn.note('build plans', own.text.replace(/\.$/, ''), 'The entry keeps its record status.');
  }
  return out;
}

/** What one step comes after: `after` = links to draw, `gates` = unpassed steps that build nothing, `lost` = steps no link can be drawn to. */
function orderOf(u, units, rejected, passed) {
  const out = { after: [], gates: [], lost: u.badAfter ? ['an after field that is not a list of step ids'] : [] };
  for (const d of u.after) {
    const unit = units.get(d)?.unit;
    if (!units.has(d)) { if (!passed(d)) out.gates.push(d); }
    else if (rejected.has(d)) out.lost.push(unit + ' (step ' + d + '), which is not applied');
    else if (unit) out.after.push([d, unit]);
    else if (!passed(d)) out.lost.push('step ' + d + ', which names no unit');
  }
  return out;
}

/** The steps of one run that are this project's work. Every step is judged first, so no link is drawn to one that is not applied. */
function planRows(wave, units, ctx) {
  const { id, claims, flow: run, flowMs } = wave;
  const endOf = (u) => (claim, issued) => ctx.ended(u.unit, (jobs) => jobs.endOfClaim(join(ctx.root, 'units'), u.unit, claim, issued));
  const rejected = rejectedSteps(wave, units, ctx);
  const rows = [];
  for (const [sid, u] of units) {
    if (!u.unit || !ctx.codes.has(u.unit) || rejected.has(sid)) continue;
    const { after, gates, lost } = orderOf(u, units, rejected, (d) => DONE_STATES.has(run.steps?.[d]?.status));
    const claim = claims.claims?.[sid];
    const state = stepState(run, sid, claim, u, endOf(u));
    // A claim says the step was taken. That it runs is only said when the program of its job is found.
    const checked = !state.startsWith('RUNNING') || ctx.ended(u.unit, (jobs) => jobs.claimRuns(join(ctx.root, 'units'), u.unit, claim)) === true;
    rows.push([u.unit, {
      wave: id, step: sid, state, checked, running: run.status === 'running', after, gates,
      unclear: lost.length && state !== 'DONE' ? u.unit + ': plan ' + id + ' step ' + sid + ' comes after ' + lost.join(' and ') + '. That order is not drawn and is not confirmed.' : null,
      brief: u.brief, file: 'units/' + id + '/wave.stratum.yaml', modifiedAt: iso(flowMs),
    }]);
  }
  return rows;
}

/**
 * Map unit code -> its plan step, over every claimed run (no recent-activity window: an old run still orders work). A step
 * that is not proven to be this project's is left out: the record carries why (`_notes`, `_unclearPlan`). A step that comes
 * after one left out keeps its state and says so (`unclear`).
 */
function readPlans(ctx, cfg, codes, copies, labels) {
  const { cache, paths, warn, base, env, ended } = ctx;
  const plans = new Map();
  if (!paths.claimsDir || !cache.stat(paths.claimsDir)) return plans; // no build plan has ever run on this machine
  const owns = ownershipOf({
    listed: list(cfg.plans), copies, used: (code) => codes.get(code)._sourceAt, unitsDir: resolve(base, cfg.units_dir ?? 'units'),
    sources: cfg.sources.map((s, at) => ({ name: s.name, label: labels[at], repo: resolve(base, expandHome(s.repo, env)) })),
  });
  let names;
  try { names = cache.list(paths.claimsDir).filter((n) => n.endsWith('.json')).sort(); } catch (e) {
    warn.add('build plans', 'claims folder unreadable (' + why(e) + ')', 'Plan steps, their order and gates are left out.');
    return plans;
  }
  for (const name of names) {
    const wave = readClaimedRun(cache, { claimsDir: paths.claimsDir, stratumRoot: paths.stratumRoot, name });
    const error = wave.claimsError ?? wave.flowError;
    let units = null;
    const root = planRoot(wave.claims?.wave_file) ?? paths.opsRoot ?? paths.targetRoot;
    if (!error) { try { units = runUnits(wave.flow, root); } catch (e) { warn.add('build plans', wave.id + ' run has no usable steps (' + why(e) + ')', 'Its step states are unknown.'); } }
    if (error) warn.add('build plans', wave.id + ' run unreadable (' + error + ')', 'Its step states are unknown.');
    for (const [code, plan] of units ? planRows(wave, units, { codes, owns, warn, ended, root }) : []) {
      const old = plans.get(code);
      if (old) warn.note('build plans', code + ' is in ' + old.wave + ' and ' + plan.wave, 'The running one is used.');
      if (!(old?.running && !plan.running)) plans.set(code, plan);
    }
  }
  for (const [code, { unclear }] of plans) {
    if (!unclear) continue;
    noteOn(codes.get(code), unclear);
    warn.note('build plans', unclear.replace(/\.$/, ''), 'Its start is not confirmed.');
  }
  return plans;
}

// ---- 6. Jobs and briefs ---------------------------------------------------------------------------------------------
/** A job record belongs to one entry: two entries may reuse a job name. */
export const jobKey = (entry, job) => entry + '\u0000' + job;

function readJobs(ctx, cfg, copies) {
  const { cache, base, observedAt, warn, ended } = ctx;
  const jobs = new Map();
  for (const a of list(cfg.active_work)) {
    const path = 'units/' + a.entry + '/' + a.job + '.job.json';
    const file = join(base, path);
    try {
      if (!CODE_RE.test(a.entry) || !CODE_RE.test(a.job)) throw new Error('not a job name');
      const job = JSON.parse(cache.text(file));
      const modifiedAt = iso(cache.stat(file).mtimeMs);
      // The launcher writes "running" once and never again: how the job is now, the job itself says.
      const over = job.state === 'running' ? ended(a.entry, (all) => all.endOfJob(dirname(file), a.job)) : null;
      // Running is only claimed when the program is found, and for a code that one source records.
      const alive = job.state === 'running' && !over ? ended(a.entry, (all) => all.runsNow(dirname(file), a.job)) : false;
      const check = job.state !== 'running' || over || alive === false ? 'old' : alive && !(copies.get(a.entry)?.length > 1) ? 'verified' : 'unavailable';
      jobs.set(jobKey(a.entry, a.job), { check, state: over ? JOB_END_WORDS[over.end] : job.state ?? null, started: job.started ?? null, modifiedAt, readText: observedAt + ' from ' + path + ', record written ' + modifiedAt });
    } catch (e) { warn.add('jobs', 'job record for ' + a.entry + ' unreadable (' + why(e) + ')', 'Whether its job still runs is unknown.'); }
  }
  return jobs;
}

/** Does a listed path start with a repo name? The config says which; else the ops reader's own rule; else sibling folders. */
function qualifiedRule(ctx, cfg, origin) {
  const { cache, base, env, warn } = ctx;
  if (Array.isArray(cfg.repo_prefixes)) {
    const names = cfg.repo_prefixes.filter((p) => typeof p === 'string');
    return (f) => names.some((p) => (p.endsWith('*') ? f.startsWith(p.slice(0, -1)) && f.slice(p.length - 1).indexOf('/') > 0 : f.startsWith(p + '/')));
  }
  if (origin === 'ops') {
    try {
      const m = /^REPO_QUALIFIED = re\.compile\(r"([^"]+)"\)$/m.exec(cache.text(join(base, OPS_PREFIX_RULE_FILE)));
      if (m) { const re = new RegExp(m[1]); return (f) => re.test(f); }
    } catch { /* named just below */ }
    warn.add('file scopes', 'the ops rule for repo names could not be read', 'Folders beside the configured repos are used as repo names.');
  }
  const names = new Set();
  for (const s of cfg.sources) {
    const repo = resolve(base, expandHome(s.repo, env));
    names.add(basename(repo));
    try { for (const n of cache.list(dirname(repo))) if (cache.stat(join(dirname(repo), n))?.dir) names.add(n); } catch { /* the repo itself still counts */ }
  }
  return (f) => f.includes('/') && names.has(f.split('/')[0]);
}

/** code, plan -> {files|null, source, why, reason}: agreed brief (or its listed files), else the plan's, else the unit's. */
function scopeReader(ctx, cfg, origin) {
  const { cache, base, warn } = ctx;
  const qualified = qualifiedRule(ctx, cfg, origin);
  const unitsDir = resolve(base, cfg.units_dir ?? 'units');
  const judge = (files, source) => {
    if (!files.length) return { files: null, source, why: 'no ## Files list', reason: 'no_list' };
    const bare = files.filter((f) => !qualified(f)).length;
    if (bare) return { files: null, source, why: bare + ' of ' + files.length + ' listed paths not repo-qualified', reason: 'unqualified' };
    return { files, source, why: null, reason: 'known' };
  };
  return (code, plan) => {
    const agreed = cfg.agreed_briefs?.[code] ?? {};
    if (list(agreed.files).length) return judge([...agreed.files], agreed.brief + ' (agreed; file list in config)');
    const found = [agreed.brief, plan?.brief, CODE_RE.test(code) ? join(unitsDir, code, 'brief.md') : null].filter(Boolean)
      .find((f) => { const s = cache.stat(resolve(base, f)); return s && !s.dir; });
    if (!found) return { files: null, source: null, why: 'no brief', reason: 'no_brief' };
    const source = agreed.brief === found ? found + ' (agreed)' : basename(found);
    try { return judge(briefFiles(cache.text(resolve(base, found))), source); } catch (e) {
      warn.add('file scopes', 'brief for ' + code + ' unreadable (' + why(e) + ')', 'Its file scope is unknown.');
      return { files: null, source, why: 'brief unreadable', reason: 'no_list' };
    }
  };
}

/**
 * Every root the config names, once. A root with no record is one WARNING and an incomplete reading: its initiative is drawn
 * around a placeholder. A target end with no record is not a member; its target already reads "missing" on its own.
 */
export function configuredRoots(cfg) {
  return [...new Set(list(cfg.trees).flatMap((t) => list(t.roots)).filter((c) => typeof c === 'string' && c))];
}

function missingConfigured(cfg, records, warn) {
  for (const code of configuredRoots(cfg)) if (!records.has(code)) warn.add('records', code + ' is a configured root but has no feature.json record', 'Its initiative is drawn around a placeholder.');
}

// ---- 7. One snapshot ------------------------------------------------------------------------------------------------
/** One per server: file cache, records by commit, and which warnings were already logged. */
export const createInitiativeCache = () => ({ files: createSourceFileCache(), commits: new Map(), said: new Set() });

/**
 * Read everything for one workspace. `paths` = {targetRoot, featuresDir, opsRoot, stratumRoot, claimsDir}.
 * Returns {state, observedAt, config, cfg, sources, warnings, records, plans, jobs, scopeOf}; `cfg` is null unless ready.
 */
export async function readInitiativeSources({ paths, env = process.env, now = Date.now(), cache = createInitiativeCache(), log = console.warn, programs = readPrograms }) {
  const observedAt = iso(now);
  const warn = warner(log, cache.said);
  const { cfg = null, base, state = 'ready', origin, label, modifiedAt, error = null, unmatched = null } = selectConfig(cache.files, { ...paths, env });
  const config = { origin, label, modifiedAt, error, setup: state === 'unconfigured' ? SETUP_TEXT : null };
  if (!cfg) {
    if (error) warn.add('config', label + ' ' + error, 'No initiative can be shown.');
    if (unmatched) warn.add('config', unmatched, 'Whether it covers this workspace is unknown.');
    return { state, observedAt, config, cfg, sources: [], warnings: warn.rows, complete: false, records: new Map(), plans: new Map(), jobs: new Map(), scopeOf: null };
  }
  const life = jobReading({ jobsDir: paths.jobsDir, programs });
  let unlisted = false; // the program list could not be read: said once
  /** The end of a job, or null with a warning when it cannot be read: that is never read as an end. */
  const ended = (code, ask) => {
    try { return ask(life); } catch (e) {
      const lost = 'Whether its job still runs is unknown.';
      if (e?.code === 'NO_PROGRAMS') { if (!unlisted) warn.note('jobs', e.message, 'A job that died is not seen.'); unlisted = true; }
      else warn.add('jobs', 'a job record of ' + code + ' is unreadable (' + why(e) + ')', lost);
      return null;
    }
  };
  const ctx = { cache: cache.files, memo: cache.commits, env, base, paths, warn, observedAt, ended };
  const read = await Promise.all(cfg.sources.map((s) => readSource(ctx, s)));
  const records = new Map(); const copies = new Map(); // code -> every source that records it, by its place in the config
  const labels = sourceLabels(cfg.sources);
  for (const [at, { recs }] of read.entries()) {
    for (const [code, rec] of recs) {
      if (!records.has(code)) { rec._sourceAt = at; records.set(code, rec); }
      copies.set(code, [...(copies.get(code) ?? []), at]);
    }
  }
  settleCopies({ read, records, copies, labels, warn });
  for (const [code, r] of records) if (r._unconfirmed) noteOn(r, code + ': belongs to ' + r._unconfirmed + ', which has not confirmed the status copied here. It is not counted as done.');
  for (const [code, held] of copies) if (held.length > 1) noteOn(records.get(code), copiesText(code, held.map((at) => labels[at])));
  missingConfigured(cfg, records, warn);
  const plans = readPlans(ctx, cfg, records, copies, labels);
  const jobs = readJobs(ctx, cfg, copies);
  // Keep physical identities on the server. The public initiative contract
  // still describes the exact reading without disclosing local roots.
  function evidence(code) {
    const row = records.get(code);
    if (!row || row.code !== code) return null;
    if (copies.get(code)?.length !== 1) return { ambiguous: true };
    const root = read[row._sourceAt].root;
    return root && { file: join(root, row._path), digest: row._recordDigest };
  }
  const holdsOf = holdsReader({ cache: cache.files, opsRoot: paths.opsRoot, cfg, copies, warn });
  return { holdsOf, evidence, state, observedAt, config, cfg, sources: read.map((r) => r.row), warnings: warn.rows, complete: !warn.lossy, records, plans, jobs, scopeOf: scopeReader(ctx, cfg, origin) };
}