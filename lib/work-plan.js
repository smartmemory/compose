/**
 * lib/work-plan.js — the plan record: one door for every plan write and read (COMP-LIVE-PLAN-EDIT-1 piece 1,
 * COMP-PLAN-RECORD-BUILD-1).
 *
 * A plan is one chain of steps. Its store is an append-only change log, `<root>/.compose/data/work-plans/<slug>.jsonl`
 * (slug = plan id with `/` -> `__`), folded into the plan on every read. There is no in-process cache: the version check
 * depends on reading the file under the lock. The step model is ops `plan_dag.py`'s `## DAG` row (step,
 * depends_on, state, artifact, repo) with the same checks: unknown names, self dependency, cycles, HELD needs a 10+ char
 * reason. Contract: contracts/work-plan.schema.json.
 *
 * Writes: applyChange(root, request) validates the request, takes the plan's dir lock (lib/dir-lock.js), folds the file,
 * refuses a stale base_version, applies the op, re-checks the graph, and appends one line. A refusal writes nothing.
 * An unreadable or corrupt plan file is refused by name, never read as empty.
 *
 * Settings (`.compose/compose.json` → `work_plan`), defaults by the COMP-PLAN-RECORD-BUILD-1 brief, not owner-set:
 *   table_import:  'reimport' (an edited table is recorded as one import change) | 'frozen' (a changed table is refused)
 *   state_aliases: leading word → kind, replacing the default {LANDED: done, DISPATCHED: running, PARKED: held}
 */

// ---------------------------------------------------------------- 1. imports and constants

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { lstatSync, realpathSync } from 'node:fs';
import { withProjectStops } from './replan-holds.js';
import { reviewedJob, checkReviewedJob } from './reviewed-job.js';
import { reviewedResult } from './reviewed-result.js';
import { locked as lockRoadmap } from './roadmap-journal.js';
import { withStartLedger } from './roadmap-launch-receipts.js';
import { allowRelease, lastReview, verifyReview } from './replan-record.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { acquireDirLockSync } from './dir-lock.js';
import { candidateProblems, dependencyOrder } from './work-plan-graph.js';
import { endExempt, linkJob, LinkUnchanged } from './work-plan-job.js';

export const DEFAULT_STATE_ALIASES = Object.freeze({ LANDED: 'done', DISPATCHED: 'running', PARKED: 'held' });
export const TABLE_IMPORT_MODES = Object.freeze(['reimport', 'frozen']);
const BASE_WORDS = Object.freeze({ DONE: 'done', RUNNING: 'running', READY: 'ready', FAILED: 'failed' });
const ALIAS_KINDS = new Set(['done', 'running', 'ready', 'waiting', 'held', 'failed']);
const MIN_HELD_REASON = 10;
const WAITING = /^WAITING ON\s+(.+)$/;
const HELD = /^HELD\s+(.*)$/;
const STARTED = new Set(['running', 'done']);
const SCHEMA_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'contracts', 'work-plan.schema.json');

/** A rule said no. Nothing was written. */
export class WorkPlanRefusal extends Error {}
/** The plan file exists but cannot be read or folded. Named, never treated as empty. */
export class WorkPlanCorrupt extends Error {}

// ---------------------------------------------------------------- 2. config and paths

/** -> {table_import, state_aliases, warnings}. A bad value falls back to its default with a warning naming it. */
export function loadWorkPlanConfig(root) {
  const warnings = [];
  let raw = {};
  const cfgPath = join(root, '.compose', 'compose.json');
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, 'utf-8'));
      if (cfg && cfg.work_plan !== undefined) {
        if (cfg.work_plan && typeof cfg.work_plan === 'object') raw = cfg.work_plan;
        else warnings.push(`WARNING ${cfgPath}: work_plan is not an object; defaults used`);
      }
    } catch (e) {
      warnings.push(`WARNING ${cfgPath}: unreadable (${e.message}); work_plan defaults used`);
    }
  }
  let tableImport = 'reimport';
  if (raw.table_import !== undefined) {
    if (TABLE_IMPORT_MODES.includes(raw.table_import)) tableImport = raw.table_import;
    else warnings.push(`WARNING work_plan.table_import ${JSON.stringify(raw.table_import)} is not reimport|frozen; reimport used`);
  }
  let aliases = { ...DEFAULT_STATE_ALIASES };
  if (raw.state_aliases !== undefined) {
    if (raw.state_aliases && typeof raw.state_aliases === 'object' && !Array.isArray(raw.state_aliases)) {
      aliases = {};
      for (const [word, kind] of Object.entries(raw.state_aliases)) {
        if (/^\S+$/.test(word) && ALIAS_KINDS.has(kind)) aliases[word] = kind;
        else warnings.push(`WARNING work_plan.state_aliases ${JSON.stringify(word)}: ${JSON.stringify(kind)} dropped (word without spaces → one of ${[...ALIAS_KINDS].join('|')})`);
      }
    } else warnings.push('WARNING work_plan.state_aliases is not an object; defaults used');
  }
  return { table_import: tableImport, state_aliases: aliases, warnings };
}

export function plansDir(root) {
  return join(root, '.compose', 'data', 'work-plans');
}

/** The slug rule (contract): `/` → `__`. A plan id never holds `__`, so the rule is reversible. */
export function planSlug(planId) {
  return planId.split('/').join('__');
}

export function planFile(root, planId) {
  return join(plansDir(root), `${planSlug(planId)}.jsonl`);
}

// ---------------------------------------------------------------- 3. state rules

/** The state text's leading word, a trailing `:` or `,` dropped (`DONE: owner picked` -> `DONE`). */
function leadingWord(state) {
  return state.trim().split(/\s+/)[0].replace(/[:,]+$/, '');
}

/** The kind of a state text: WAITING ON / HELD, then the leading word through plan_dag's words and the aliases, else 'other'.
 * Reading is by leading word (an imported `DONE db3465f7f` is done); writing keeps plan_dag's exact words (stateProblem). */
export function stateKind(state, aliases = DEFAULT_STATE_ALIASES) {
  if (WAITING.test(state)) return 'waiting';
  if (HELD.test(state)) return 'held';
  const word = leadingWord(state);
  if (BASE_WORDS[word]) return BASE_WORDS[word];
  if (Object.prototype.hasOwnProperty.call(aliases, word)) return aliases[word];
  return 'other';
}

export function waitingOn(state) {
  const m = WAITING.exec(state);
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/** plan_dag.check_text's state rule for one step. -> problem text or null. strict=false (import) lets free text through. */
function stateProblem(step, names, aliases, strict) {
  const { state } = step;
  const at = `step \`${step.step}\``;
  const held = HELD.exec(state);
  if (held) {
    return held[1].trim().length < MIN_HELD_REASON
      ? `${at}: HELD needs a reason of ${MIN_HELD_REASON}+ chars (owner hold, quota), got \`${state}\`` : null;
  }
  if (WAITING.test(state)) {
    const ws = waitingOn(state);
    if (!ws.length) return `${at}: \`WAITING ON\` names no step`;
    const unknown = ws.find((w) => !names.has(w));
    return unknown && strict ? `${at}: WAITING ON unknown step \`${unknown}\`` : null;
  }
  const plainWord = BASE_WORDS[leadingWord(state)] && state.trim() !== leadingWord(state);
  if (strict && (stateKind(state, aliases) === 'other' || plainWord)) {
    return `${at}: state \`${state}\` is not RUNNING | READY | WAITING ON <step> | DONE | HELD <reason> (or a state_aliases word)`;
  }
  return null;
}

/** Import warnings, never refusals (the table is read as written): a state with no known kind, a WAITING ON naming an unknown
 * step, a HELD without a 10+ char reason, a WAITING ON naming nothing. */
function importWarnings(steps, aliases) {
  const names = new Set(steps.map((s) => s.step));
  const out = [];
  for (const s of steps) {
    if (stateKind(s.state, aliases) === 'other') out.push(`step \`${s.step}\` state \`${s.state}\` has no known kind (other)`);
    const unknown = waitingOn(s.state).filter((w) => !names.has(w));
    if (unknown.length) out.push(`step \`${s.step}\`: WAITING ON unknown step \`${unknown.join(',')}\``);
    const p = stateProblem(s, names, aliases, false);
    if (p) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- 4. graph (lib/work-plan-graph.js)

export { MAX_STEPS, candidateProblems, dependencyOrder, findCycle } from './work-plan-graph.js';

/** The parsed table's identity: sha256 of its normalized steps. A prose edit to the source file leaves it unchanged. */
export function tableSha(steps) {
  return createHash('sha256').update(JSON.stringify(steps.map((s) => { const { job, ...t } = normStep(s); return t; }))).digest('hex');
}

// ---------------------------------------------------------------- 5. ops (pure: steps in, steps + effect out)

const clone = (x) => JSON.parse(JSON.stringify(x));

function normStep(s) {
  const out = { step: s.step, depends_on: [...s.depends_on], state: s.state };
  if (s.depends_on_notes && Object.keys(s.depends_on_notes).length) out.depends_on_notes = { ...s.depends_on_notes };
  if (typeof s.artifact === 'string' && s.artifact !== '') out.artifact = s.artifact;
  if (typeof s.repo === 'string' && s.repo !== '') out.repo = s.repo;
  if (typeof s.held_from === 'string') out.held_from = s.held_from;
  if (s.job && typeof s.job === 'object') out.job = clone(s.job); // set by link_job only (lib/work-plan-job.js)
  return out;
}

function need(steps, name) {
  const s = steps.find((x) => x.step === name);
  if (!s) throw new WorkPlanRefusal(`unknown step \`${name}\``);
  return s;
}

function stepDiff(before, after) {
  const was = new Map(before.map((s) => [s.step, s]));
  const now = new Map(after.map((s) => [s.step, s]));
  const added = after.filter((s) => !was.has(s.step)).map((s) => s.step);
  const removed = before.filter((s) => !now.has(s.step));
  const changed = after.filter((s) => was.has(s.step) && JSON.stringify(normStep(was.get(s.step))) !== JSON.stringify(normStep(s)))
    .map((s) => ({ step: s.step, before: normStep(was.get(s.step)), after: normStep(s) }));
  return { added, removed, changed };
}

/** The started-step invariant, checked on every candidate by the one write path (applyLocked), whatever op made it:
 * a done step stays exactly as it is and is never removed; a running step is never removed, only goes to DONE (another
 * running-kind state text keeps it running), and keeps its structural fields (RUNNING_FIXED). `artifact` is an annotation
 * and may change. -> list of breaches, each naming the step and the rule. */
const RUNNING_FIXED = [
  ['dependencies', (x) => JSON.stringify([x.depends_on, x.depends_on_notes || {}])],
  ['repo', (x) => x.repo ?? ''],
  ['hold', (x) => x.held_from ?? null],
];
function startedProblems(before, after, aliases, exempt = new Set()) {
  const now = new Map(after.map((s) => [s.step, normStep(s)]));
  const out = [];
  for (const b of before.map(normStep)) {
    const kind = stateKind(b.state, aliases);
    if (!STARTED.has(kind)) continue;
    const a = now.get(b.step);
    if (!a) { out.push(`${b.step} is ${kind}; ${kind === 'running' ? 'stop it first' : 'a done step stays'}`); continue; }
    if (kind === 'done') {
      if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${b.step} is done; a done step stays`);
      continue;
    }
    if (!exempt.has(b.step) && !['running', 'done'].includes(stateKind(a.state, aliases))) out.push(`${b.step} is running; a running step only goes to DONE`);
    for (const [field, get] of RUNNING_FIXED) {
      if (JSON.stringify(get(a)) !== JSON.stringify(get(b))) out.push(`${b.step} is running; its ${field} ${field === 'dependencies' ? 'are' : 'is'} fixed`);
    }
  }
  return out;
}

/** Each op: (steps, request, ctx) -> {steps, effect, summary}. Throws WorkPlanRefusal. `ctx.aliases` for state kinds;
 * `ctx.replay` (the fold) skips the kind rules, so a later state_aliases edit never makes a stored change fail to replay. */
const OPS = {
  create(steps, req) {
    const next = req.steps.map(normStep);
    return { steps: next, effect: { steps: next.length }, summary: `plan created with ${next.length} steps` };
  },
  import(steps, req, ctx) {
    const jobs = new Map(steps.filter((s) => s.job).map((s) => [s.step, s.job])); // a table has no jobs: a step keeps its link
    const next = req.steps.map((s) => normStep(jobs.has(s.step) ? { ...s, job: jobs.get(s.step) } : s));
    const d = stepDiff(steps, next);
    const warnings = importWarnings(next, ctx.aliases);
    const summary = steps.length
      ? `imported from table: +${d.added.length} -${d.removed.length} ~${d.changed.length}`
      : `imported from table (${next.length} steps)`;
    return { steps: next, effect: { steps: next.length, ...d, warnings }, summary };
  },
  add_step(steps, req) {
    if (steps.some((s) => s.step === req.step.step)) throw new WorkPlanRefusal(`step \`${req.step.step}\` already exists`);
    const added = normStep(req.step);
    return { steps: [...steps, added], effect: { added }, summary: `added \`${added.step}\`` };
  },
  remove_step(steps, req, ctx) {
    const s = need(steps, req.step);
    const kind = stateKind(s.state, ctx.aliases);
    if (!ctx.replay && STARTED.has(kind)) throw new WorkPlanRefusal(`${s.step} is ${kind}; ${kind === 'running' ? 'stop it first' : 'a done step stays'}`);
    if (ctx.replay) return { steps: steps.filter((x) => x.step !== s.step), effect: { removed: normStep(s) }, summary: `removed \`${s.step}\`` };
    const users = steps.filter((x) => x.depends_on.includes(s.step)).map((x) => x.step);
    if (users.length) throw new WorkPlanRefusal(`${users.join(', ')} depend${users.length === 1 ? 's' : ''} on ${s.step}; change that first`);
    return { steps: steps.filter((x) => x.step !== s.step), effect: { removed: normStep(s) }, summary: `removed \`${s.step}\`` };
  },
  set_depends_on(steps, req, ctx) {
    const next = steps.map(clone);
    const moved = [];
    for (const c of req.changes) {
      const s = need(next, c.step);
      const kind = stateKind(s.state, ctx.aliases);
      if (!ctx.replay && STARTED.has(kind)) throw new WorkPlanRefusal(`${s.step} is ${kind}; its dependencies are fixed`);
      const before = [...s.depends_on];
      s.depends_on = [...c.depends_on];
      if (c.depends_on_notes && Object.keys(c.depends_on_notes).length) s.depends_on_notes = { ...c.depends_on_notes };
      else delete s.depends_on_notes;
      moved.push({ step: s.step, before, after: [...s.depends_on] });
    }
    return { steps: next.map(normStep), effect: { changes: moved }, summary: `depends-on changed: ${moved.map((m) => m.step).join(', ')}` };
  },
  set_state(steps, req, ctx) {
    const next = steps.map(clone);
    const s = need(next, req.step);
    if (!ctx.replay && stateKind(s.state, ctx.aliases) === 'done') throw new WorkPlanRefusal(`${s.step} is done; a done step stays`);
    const from = s.state;
    s.state = req.state;
    delete s.held_from;
    return { steps: next.map(normStep), effect: { step: s.step, from, to: req.state }, summary: `\`${s.step}\`: ${from} -> ${req.state}` };
  },
  hold(steps, req, ctx) {
    const next = steps.map(clone);
    const held = [];
    for (const name of req.steps) {
      const s = need(next, name);
      const kind = stateKind(s.state, ctx.aliases);
      if (!ctx.replay && STARTED.has(kind)) throw new WorkPlanRefusal(`${s.step} is ${kind}; only a step not started can be held`);
      if (typeof s.held_from === 'string') throw new WorkPlanRefusal(`${s.step} is already held`);
      held.push({ step: s.step, from: s.state });
      s.held_from = s.state;
      s.state = `HELD ${req.reason}`;
    }
    return { steps: next.map(normStep), effect: { held }, summary: `held ${held.length}: ${held.map((h) => h.step).join(', ')}` };
  },
  link_job(steps, req, ctx) {
    return linkJob(steps.map(normStep), req, { ...ctx, kind: (st) => stateKind(st, ctx.aliases), refuse: (m) => new WorkPlanRefusal(m) });
  },
  release(steps, req) {
    const next = steps.map(clone);
    const released = [];
    for (const name of req.steps) {
      const s = need(next, name);
      if (typeof s.held_from !== 'string') throw new WorkPlanRefusal(`${s.step} is not held by a hold change; set its state instead`);
      released.push({ step: s.step, from: s.state, to: s.held_from });
      s.state = s.held_from;
      delete s.held_from;
    }
    return { steps: next.map(normStep), effect: { released }, summary: `released ${released.length}: ${released.map((r) => r.step).join(', ')}` };
  },
};

/** Steps whose state an op wrote; only those get the strict state check (an imported free-text state elsewhere stays). */
function touchedStates(req) {
  if (req.op === 'create') return req.steps.map((s) => s.step);
  if (req.op === 'add_step') return [req.step.step];
  if (req.op === 'set_state') return [req.step];
  return [];
}

// ---------------------------------------------------------------- 6. fold and read

/** Pure fold of stored records -> {plan_id, unit, version, source, steps, last (newest record), table_sha (of the newest import)}. Throws WorkPlanCorrupt on a record that does not replay. */
export function foldRecords(records, planId, aliases = DEFAULT_STATE_ALIASES, where = planId) {
  let plan = { plan_id: planId, version: 0, steps: [] };
  records.forEach((rec, i) => {
    const bad = (why) => new WorkPlanCorrupt(`${where} line ${i + 1}: ${why}`);
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) throw bad('not an object');
    if (rec.plan_id !== planId) throw bad(`plan_id ${JSON.stringify(rec.plan_id)} is not ${planId}`);
    if (rec.version !== i + 1 || rec.base_version !== i) throw bad(`version ${rec.version} (base ${rec.base_version}) out of sequence, expected ${i + 1}`);
    if (rec.review || rec.reviewHash) {
      try { verifyReview(rec, records, i); } catch (e) { throw bad(e.message); }
    }
    if (!Object.hasOwn(OPS, rec.op)) throw bad(`unknown op ${JSON.stringify(rec.op)}`);
    if (rec.op === 'create' && i !== 0) throw bad('create after the first line');
    if (i === 0 && rec.op !== 'create' && rec.op !== 'import') throw bad(`first line is ${rec.op}, not create or import`);
    let r;
    try { r = OPS[rec.op](plan.steps, rec, { aliases, replay: true }); } catch (e) { throw bad(`does not replay: ${e.message}`); }
    plan = { ...plan, version: rec.version, steps: r.steps, last: rec };
    if (rec.op === 'import') plan.table_sha = tableSha(r.steps);
    if (rec.unit) plan.unit = rec.unit;
    if (rec.source) plan.source = rec.source;
  });
  return plan;
}

/** -> stored records ([] when the plan does not exist). Throws WorkPlanCorrupt on an unreadable file or a bad line. */
export function readPlanRecords(root, planId) {
  const file = planFile(root, planId);
  let text;
  try { text = readFileSync(file, 'utf-8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw new WorkPlanCorrupt(`${file}: unreadable (${e.code || e.message})`);
  }
  if (text !== '' && !text.endsWith('\n')) throw new WorkPlanCorrupt(`${file}: last line is torn (no newline)`);
  const lines = text === '' ? [] : text.slice(0, -1).split('\n');
  return lines.map((line, i) => {
    try { return JSON.parse(line); } catch (e) { throw new WorkPlanCorrupt(`${file} line ${i + 1}: not JSON (${e.message})`); }
  });
}

/** The plan view (contract planView), or null when there is no plan. Folds from disk on every call. */
export function readPlan(root, planId, { config } = {}) {
  const cfg = config || loadWorkPlanConfig(root), records = readPlanRecords(root, planId);
  if (!records.length) return null;
  return planView(withProjectStops(root, foldRecords(records, planId, cfg.state_aliases, planFile(root, planId)), records, cfg.state_aliases), records, cfg.state_aliases);
}

export function planView(plan, records, aliases = DEFAULT_STATE_ALIASES) {
  const byName = new Map(plan.steps.map((s) => [s.step, s]));
  const kindOf = (n) => stateKind(byName.get(n).state, aliases);
  const steps = plan.steps.map((s) => {
    const v = normStep(s);
    const out = { step: v.step, depends_on: v.depends_on };
    if (v.depends_on_notes) out.depends_on_notes = v.depends_on_notes;
    out.state = v.state;
    out.state_kind = stateKind(v.state, aliases);
    if (v.artifact !== undefined) out.artifact = v.artifact;
    if (v.repo !== undefined) out.repo = v.repo;
    if (v.held_from !== undefined) out.held_from = v.held_from;
    if (v.job !== undefined) out.job = v.job;
    return out;
  });
  const ready = [];
  const blocked = [];
  for (const s of steps) {
    if (s.state_kind !== 'ready' && s.state_kind !== 'waiting') continue;
    const open = s.depends_on.filter((d) => !byName.has(d) || kindOf(d) !== 'done');
    if (open.length) blocked.push({ step: s.step, waiting_on: open });
    else ready.push(s.step);
  }
  const view = { plan_id: plan.plan_id };
  if (plan.unit) view.unit = plan.unit;
  view.version = plan.version;
  if (plan.source) view.source = plan.source;
  Object.assign(view, { steps, order: dependencyOrder(plan.steps), ready, blocked, log: records });
  return view;
}

/** Every plan in the store: {plan_id, version, steps, ready} counts, or with `full` the plan view without its log (contract
 * listFullItem, one call for every plan's steps), or {file, plan_id, error} for one that does not read. */
export function listPlans(root, { full = false } = {}) {
  const dir = plansDir(root);
  if (!existsSync(dir)) return [];
  const cfg = loadWorkPlanConfig(root);
  return readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort().map((f) => {
    const planId = f.slice(0, -'.jsonl'.length).split('__').join('/');
    try {
      const v = readPlan(root, planId, { config: cfg });
      if (!v) return { file: f, plan_id: planId, error: 'empty file' };
      if (full) { const { log, ...view } = v; return { ...view, log_length: log.length }; }
      return { plan_id: planId, version: v.version, steps: v.steps.length, ready: v.ready.length };
    } catch (e) {
      return { file: f, plan_id: planId, error: e.message };
    }
  });
}

// ---------------------------------------------------------------- 7. write

let _ajv = null;
function validator(name) {
  if (!_ajv) {
    _ajv = new Ajv({ strict: false, allErrors: true });
    addFormats(_ajv);
    _ajv.addSchema(JSON.parse(readFileSync(SCHEMA_PATH, 'utf-8')), 'work-plan');
  }
  return _ajv.getSchema(`work-plan#/definitions/${name}`);
}

function shapeErrors(req) {
  const errs = (v) => (v.errors || []).map((e) => `${e.instancePath || '/'} ${e.message}`);
  if (!req || typeof req !== 'object' || Array.isArray(req)) return ['request is not an object'];
  const base = validator('requestBase');
  if (!base(req)) return errs(base);
  const op = validator(`op_${req.op}`);
  return op(req) ? [] : errs(op);
}

/**
 * Apply one change request. -> {status: accepted|unchanged|refused|invalid, plan_id, version, summary?, reason?, errors?, warnings?}.
 * opts.now() → ms (clock seam). Nothing is written unless status is accepted.
 */
export function applyChange(root, req, opts = {}) {
  const errors = shapeErrors(req);
  if (errors.length) return { status: 'invalid', plan_id: req?.plan_id, errors };
  const cfg = opts.config || loadWorkPlanConfig(root);
  const file = planFile(root, req.plan_id);
  mkdirSync(dirname(file), { recursive: true });
  const release = acquireDirLockSync(`${file}.lock`);
  try {
    return applyLocked(root, req, cfg, file, opts);
  } finally {
    release();
  }
}

/** The import-only rules on an existing plan, after the version check. -> 'unchanged', a refusal reason, or null (go on).
 * The parsed table is compared with the newest import's (tableSha): a prose edit is unchanged. A changed table replaces the
 * plan only while nothing but imports wrote it since: a later edit by another writer is never replaced (never rebased). */
function importRefusal(req, plan, cfg) {
  if (plan.table_sha === tableSha(req.steps)) return 'unchanged';
  if (cfg.table_import === 'frozen') return 'table changed and work_plan.table_import is frozen; edit the plan with work-plan-cli.js change';
  if (plan.last.op !== 'import') {
    return `plan ${req.plan_id} changed since its last table import (v${plan.version} ${plan.last.op} by ${plan.last.by}); `
      + 'a table import would replace that edit, so edit the plan with work-plan-cli.js change';
  }
  return null;
}

// A generic request, including one with an identical by-line, cannot take this path.
export function linkReviewedStart(root, request, { reconcile = false } = {}) {
  return lockRoadmap(root, () => withStartLedger(root, () => {
    const { req, binding, row } = reviewedJob(root, request);
    const cfg = loadWorkPlanConfig(root), file = planFile(root, req.plan_id);
    if (cfg.warnings.length || realpathSync(file) !== file ||
        !lstatSync(file).isFile() || lstatSync(file).nlink !== 1) throw Error('Cannot link launch to this plan');
    const unlock = acquireDirLockSync(file + '.lock');
    try {
      const result = applyLocked(root, req, cfg, file, {}, binding);
      if (!['accepted','unchanged'].includes(result.status)) throw Error(result.reason);
      if (!reconcile) return result;
      const proof = reviewedResult(root, row);
      if (!proof) return result;
      const end = applyLocked(root, proof.req, cfg, file, {}, binding);
      if (!['accepted','unchanged'].includes(end.status)) throw Error(end.reason);
      return end;
    } finally { unlock(); }
  }));
}

function applyLocked(root, req, cfg, file, opts, binding) {
  const refused = (version, reason) => ({ status: 'refused', plan_id: req.plan_id, version, reason });
  let records;
  let plan;
  try {
    records = readPlanRecords(root, req.plan_id);
    plan = foldRecords(records, req.plan_id, cfg.state_aliases, file);
  } catch (e) {
    if (!(e instanceof WorkPlanCorrupt)) throw e;
    process.stderr.write(`WARNING work-plan: ${e.message}; write refused, the file is left as it is\n`);
    return refused(undefined, `plan file unreadable: ${e.message}`);
  }
  const current = plan.version;
  // Reviewed snapshots can be held immediately. An ordinary table, by-line or
  // state change cannot replace their selections or clear their protections.
  const approved = lastReview(records);
  if (approved && req.op === 'release') {
    try { allowRelease(root, approved, req); } catch (e) { return refused(current, e.message); }
  }
  let reconnect = false;
  if (binding) {
    req.base_version = current;
    if (shapeErrors(req).length) throw Error('Invalid verified plan link');
    const projected = checkReviewedJob(root, records, req, binding);
    reconnect = projected === 'reconnect';
    if (projected === 'unchanged')
      return { status: 'unchanged', plan_id: req.plan_id, version: current };
  }
  if (approved && !binding && !['hold', 'release'].includes(req.op))
    return refused(current, 'Review the plan revision before changing approved steps');
  if (!current && /^reviewed\/[a-f0-9]{64}$/.test(req.plan_id))
    return refused(0, 'A reviewed plan needs a project approval');
  if (req.op === 'create' && current > 0) return refused(current, `plan ${req.plan_id} exists at version ${current}`);
  if (req.op !== 'create' && req.op !== 'import' && current === 0) return refused(0, `no plan ${req.plan_id}`);
  if (req.op === 'import' && current > 0 && req.base_version === undefined) {
    return refused(current, `import onto plan ${req.plan_id} at version ${current} needs base_version (the version you read)`);
  }
  if (req.base_version !== undefined && req.base_version !== current) {
    return refused(current, `plan is at version ${current}, you sent ${req.base_version}`);
  }
  if (req.op === 'import' && current > 0) {
    const refusal = importRefusal(req, plan, cfg);
    if (refusal === 'unchanged') return { status: 'unchanged', plan_id: req.plan_id, version: current };
    if (refusal) return refused(current, refusal);
  }
  // The graph is checked on the candidate first, so a loop is named even when a kind rule would also refuse (note N6).
  const first = req.op === 'set_depends_on' ? req.changes.map((c) => c.step) : req.op === 'add_step' ? [req.step.step] : [];
  let r;
  try {
    // remove_step is exempt: removing cannot make a loop, and its own rules name a running step before its dependents (N3).
    if (req.op !== 'remove_step') {
      const graph = candidateProblems(OPS[req.op](plan.steps, req, { aliases: cfg.state_aliases, replay: true }).steps, first);
      if (graph.length) return refused(current, graph.join('; '));
    }
    r = OPS[req.op](plan.steps, req, { aliases: cfg.state_aliases, reconnect });
    if (r instanceof LinkUnchanged) return { status: 'unchanged', plan_id: req.plan_id, version: current, summary: r.summary };
    if (approved && !['hold', 'release'].includes(req.op)) {
      const held = plan.steps.filter(row => stateKind(row.state, cfg.state_aliases) === 'held');
      for (const row of held) {
        if (reconnect && row.step===req.step) continue;
        if (JSON.stringify(row) !== JSON.stringify(r.steps.find(item => item.step === row.step)))
          throw new WorkPlanRefusal('Release the held step separately: ' + row.step);
      }
    }
    // One started-step check for every op, so no door (or pair of doors) can drop a running or done step's protection.
    const started = startedProblems(plan.steps, r.steps, cfg.state_aliases, endExempt(req));
    if (started.length) throw new WorkPlanRefusal(`${req.op === 'import' ? 'table import refused: ' : ''}${started.join('; ')}`);
  } catch (e) {
    if (e instanceof WorkPlanRefusal) return refused(current, e.message);
    throw e;
  }
  const names = new Set(r.steps.map((s) => s.step));
  const problems = [];
  for (const name of touchedStates(req)) {
    const p = stateProblem(r.steps.find((s) => s.step === name), names, cfg.state_aliases, true);
    if (p) problems.push(p);
  }
  problems.push(...candidateProblems(r.steps, first));
  if (problems.length) return refused(current, problems.join('; '));
  if (req.op === 'import' && current > 0 && JSON.stringify(r.steps) === JSON.stringify(plan.steps.map(normStep))) {
    return { status: 'unchanged', plan_id: req.plan_id, version: current };
  }
  if (req.op === 'set_state' && r.effect.from === r.effect.to) return { status: 'unchanged', plan_id: req.plan_id, version: current };
  const rec = { ...req, base_version: current, version: current + 1, ts: new Date(opts.now ? opts.now() : Date.now()).toISOString(), summary: r.summary, effect: r.effect };
  try {
    planView(foldRecords([...records, rec], req.plan_id, cfg.state_aliases, file), [...records, rec], cfg.state_aliases);
  } catch (e) {
    return refused(current, `the changed plan does not read back: ${e.message}`);
  }
  appendFileSync(file, `${JSON.stringify(rec)}\n`, {flush:true});
  const out = { status: 'accepted', plan_id: req.plan_id, version: rec.version, summary: r.summary };
  const warnings = r.effect.warnings || []; // config warnings go to stderr once per CLI run, not per result
  if (warnings.length) out.warnings = warnings;
  return out;
}

// The host constructs the candidate from a fresh reading under the roadmap and plan locks.
// This is deliberately separate from the generic command registry and its caller-supplied by-line.
export function writeReviewedPlan(root, planId, prepare) {
  if (!/^reviewed\/[a-f0-9]{64}$/.test(planId)) throw Error('Invalid reviewed plan');
  const cfg = loadWorkPlanConfig(root);
  if (cfg.warnings.length) throw Error('Plan settings unreadable');
  const file = planFile(root, planId);
  for (const dir of [join(root, '.compose'), join(root, '.compose/data'), plansDir(root)]) {
    if (!lstatSync(dir, { throwIfNoEntry:false })) mkdirSync(dir, { mode:0o700 });
    if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw Error('Plan binding changed');
  }
  const unlock = acquireDirLockSync(file + '.lock');
  try {
    const stat = lstatSync(file, { throwIfNoEntry:false });
    if (stat && (!stat.isFile() || !stat.size || stat.nlink !== 1)) throw Error('Plan history unreadable');
    const records = readPlanRecords(root, planId);
    const plan = foldRecords(records, planId, cfg.state_aliases, file);
    const { record, result, verify } = prepare(records, plan);
    if (!record) return result;
    if (!record.review) throw Error('Missing host approval');
    const next = foldRecords([...records,record], planId, cfg.state_aliases, file);
    const faults = [...candidateProblems(next.steps), ...startedProblems(plan.steps, next.steps, cfg.state_aliases)];
    for (const row of plan.steps.filter(s => s.held_from !== undefined)) {
      const replacement = next.steps.find(s => s.step === row.step);
      if (JSON.stringify(row) !== JSON.stringify(replacement)) faults.push('Release the hold separately: ' + row.step);
    }
    if (!next.steps.length || faults.length) throw Error(faults.join(', ') || 'No steps in this plan');
    if (!validator('planView')(planView(next,[...records,record],cfg.state_aliases)))
      throw Error('Invalid reviewed plan');
    verify();
    appendFileSync(file, JSON.stringify(record) + '\n', { flag:stat ? 'a' : 'wx', mode:0o600, flush:true });
    return result;
  } finally { unlock(); }
}
