/**
 * lib/work-plan-job.js — the `link_job` op: a launched job written into its plan step (COMP-LIVE-PLAN-EDIT-1 piece 2,
 * COMP-PLAN-JOB-WRITE-1). Pure: steps in, steps + effect out. Called from lib/work-plan.js OPS (the one write door), which
 * runs the version check, the graph check and the started-step check around it.
 *
 * Two forms (contract op_link_job):
 *   launch  {job: {id, label, session, mark, engine, host?, work_kind?, launched_at}, state?}  -> step.job set, state RUNNING
 *   end     {end: {label, mark, state, at, outcome?}}                                        -> job.ended, state DONE | FAILED | back
 *
 * Rules (not applied on replay: a stored change always replays):
 *   - a done step is refused (done is immutable); a held step is refused (release it first);
 *   - launch: the state written is running-kind; a step whose job has not ended is relinked only when `replaces` is the old
 *     job's launch id (mark) (a relaunch; COMP-PLAN-STEP-STATE-1 r3: never a label), and the step keeps the state it had before
 *     the first launch (`job.from`);
 *     the same label and mark again is `unchanged` (a spool replayed twice writes once);
 *   - end: only the step's own launch ends it (same mark, COMP-PLAN-STEP-STATE-1 r3); its state is done-kind, failed-kind, or exactly `job.from` (a launch the
 *     gate refused puts the step back); an ended job sent again with the same state is `unchanged`.
 * The end form is the one way a running step leaves running for something other than DONE: the job that made it running says
 * how it ended. lib/work-plan.js startedProblems exempts exactly that step for exactly that op (`endExempt`).
 */

// ---------------------------------------------------------------- 1. imports and constants

export class LinkUnchanged {
  constructor(summary) { this.summary = summary; }
}

const JOB_KEYS = ['id', 'label', 'session', 'mark', 'engine', 'host', 'work_kind', 'launched_at'];

// ---------------------------------------------------------------- 2. public API

/** The step names an end request exempts from "a running step only goes to DONE" (the job's own end). */
export function endExempt(req) {
  return req.op === 'link_job' && req.end ? new Set([req.step]) : new Set();
}

/** (steps, req, ctx{kind(state) -> kind, replay, refuse(msg) -> Error}) -> {steps, effect, summary} | LinkUnchanged. */
export function linkJob(steps, req, ctx) {
  const next = steps.map((s) => JSON.parse(JSON.stringify(s)));
  const s = next.find((x) => x.step === req.step);
  if (!s) throw ctx.refuse(`unknown step \`${req.step}\``);
  // Step 1: the same end sent again (a replayed spool) is unchanged, also once it made the step done.
  const j = s.job;
  if (!ctx.replay && req.end && j && j.ended && sameLaunch(j, req.end) && s.state === req.end.state) {
    return new LinkUnchanged(`${s.step}: job ${j.label} already ended`);
  }
  if (!ctx.replay && !ctx.reconnect) startedRule(s, ctx);
  const r = req.end ? endJob(s, req, ctx) : launchJob(s, req, ctx);
  if (r instanceof LinkUnchanged) return r;
  return { steps: next, effect: r.effect, summary: r.summary };
}

// ---------------------------------------------------------------- 3. helpers

/** COMP-PLAN-STEP-STATE-1 r3: one launch is named by its launch id (mark) only; an absent or blank mark names none. */
function sameLaunch(job, ref) {
  return markOk(job.mark) && job.mark === ref.mark;
}

/** COMP-PLAN-STEP-STATE-1 r4 (review M3): a launch id has at least one non-space character; a blank or whitespace one names none. */
export function markOk(v) {
  return typeof v === 'string' && MARK_CHAR.test(v);
}

/** r5 (review-r4 M6): one whitespace set for every reader: JavaScript \s plus what Python str.isspace adds (U+001C-U+001F, U+0085). */
const MARK_CHAR = /[^\s\u001c-\u001f\u0085]/;

/** r5: launches already recorded on a step's job (a job stored before r5 carries no count: it is one launch, or two if it replaced one). */
function launchesBefore(job) {
  if (!job || typeof job !== 'object') return 0;
  if (Number.isInteger(job.launches) && job.launches > 0) return job.launches;
  return job.replaces !== undefined ? 2 : 1;
}

function startedRule(s, ctx) {
  const kind = ctx.kind(s.state);
  if (kind === 'done') throw ctx.refuse(`${s.step} is done; a done step stays`);
  if (kind === 'held') throw ctx.refuse(`${s.step} is held; release it first`);
}

function launchJob(s, req, ctx) {
  const state = req.state || 'RUNNING';
  const old = s.job && !s.job.ended ? s.job : null;
  if (!ctx.replay) {
    if (ctx.kind(state) !== 'running') throw ctx.refuse(`${s.step}: a launch writes a running state, not \`${state}\``);
    if (!markOk(req.job.mark)) throw ctx.refuse(`${s.step}: a launch names its launch id (mark); a blank or whitespace one names none`);
    if (old && sameLaunch(old, req.job)) return new LinkUnchanged(`${s.step} already runs ${old.label}`);
    // COMP-PLAN-STEP-STATE-1 r4 (review H4): a supplied predecessor is checked against the step's CURRENT job, ended or not. An
    // intervening launch that ended (FAILED, back to its state) does not switch the check off: a stale continuation is refused.
    if (req.replaces !== undefined && !(s.job && sameLaunch(s.job, { mark: req.replaces }))) {
      throw ctx.refuse(`${s.step}: replaces names launch ${req.replaces}, but the step's job is ${s.job ? `${s.job.label} launch ${s.job.mark ?? '(no launch id)'}` : 'none'}`);
    }
    if (old && !sameLaunch(old, { mark: req.replaces })) {
      throw ctx.refuse(`${s.step} runs job ${old.label} launch ${old.mark ?? '(no launch id)'} (not ended); a relaunch names that launch id in replaces`);
    }
  }
  // Step 1: the state before the first launch is kept across relaunches, so a refused relaunch still puts the step back.
  const from = old ? old.from : s.state;
  const job = {};
  for (const k of JOB_KEYS) if (req.job[k] !== undefined) job[k] = req.job[k];
  job.from = from;
  // r4: the replaced launch is kept on the job (append-only evidence; r5 readers count it as a second launch, never judge it over)
  if (req.replaces !== undefined) job.replaces = req.replaces;
  // r5 (review-r4 H1-H3): every launch op ever applied to this step, fresh or relaunch, ended or not, on a write AND on replay of
  // stored history. A reader shows a launch's liveness or outcome only when this is 1; more is "unknown" until the shared door.
  job.launches = launchesBefore(s.job) + 1;
  const prev = s.state;
  s.job = job;
  s.state = state;
  const effect = { step: s.step, from: prev, to: state, job: job.label };
  if (old) effect.replaced = old.label;
  return { effect, summary: `\`${s.step}\`: ${prev} -> ${state} (job ${job.label}${old ? `, replaces ${old.label}` : ''})` };
}

function endJob(s, req, ctx) {
  const { end } = req;
  const job = s.job;
  if (!ctx.replay) {
    if (!job) throw ctx.refuse(`${s.step} has no job; nothing to end`);
    if (!markOk(end.mark)) throw ctx.refuse(`${s.step}: an end names its launch id (mark); a blank or whitespace one names none`);
    if (!sameLaunch(job, end)) {
      throw ctx.refuse(`${s.step} runs job ${job.label} launch ${job.mark ?? '(no launch id)'}, not ${end.label} launch ${end.mark}`);
    }
    if (job.ended) {
      if (s.state === end.state) return new LinkUnchanged(`${s.step}: job ${job.label} already ended`);
      throw ctx.refuse(`${s.step}: job ${job.label} already ended as \`${s.state}\``);
    }
    const kind = ctx.kind(end.state);
    if (kind !== 'done' && kind !== 'failed' && end.state !== job.from) {
      throw ctx.refuse(`${s.step}: a job ends as DONE, FAILED or the state before its launch (\`${job.from}\`), not \`${end.state}\``);
    }
  }
  const prev = s.state;
  s.job = { ...job, ended: true, ended_at: end.at, ended_state: end.state };
  if (end.outcome !== undefined) s.job.outcome = end.outcome;
  s.state = end.state;
  return {
    effect: { step: s.step, from: prev, to: end.state, job: end.label, ended: true },
    summary: `\`${s.step}\`: ${prev} -> ${end.state} (job ${end.label} ended)`,
  };
}
