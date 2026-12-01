/**
 * lib/work-plan-job.js — the `link_job` op: a launched job written into its plan step (COMP-LIVE-PLAN-EDIT-1 piece 2,
 * COMP-PLAN-JOB-WRITE-1). Pure: steps in, steps + effect out. Called from lib/work-plan.js OPS (the one write door), which
 * runs the version check, the graph check and the started-step check around it.
 *
 * Two forms (contract op_link_job):
 *   launch  {job: {id, label, session, mark, engine, host?, work_kind?, launched_at}, state?}  -> step.job set, state RUNNING
 *   end     {end: {label, state, at, outcome?}}                                              -> job.ended, state DONE | FAILED | back
 *
 * Rules (not applied on replay: a stored change always replays):
 *   - a done step is refused (done is immutable); a held step is refused (release it first);
 *   - launch: the state written is running-kind; a step whose job has not ended is relinked only when `reason` names the old
 *     label (a relaunch, e.g. `-W1`), and the step keeps the state it had before the first launch (`job.from`);
 *     the same label and mark again is `unchanged` (a spool replayed twice writes once);
 *   - end: only the step's own job ends it (same label); its state is done-kind, failed-kind, or exactly `job.from` (a launch the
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
  if (!ctx.replay && req.end && j && j.ended && j.label === req.end.label && s.state === req.end.state) {
    return new LinkUnchanged(`${s.step}: job ${j.label} already ended`);
  }
  if (!ctx.replay) startedRule(s, ctx);
  const r = req.end ? endJob(s, req, ctx) : launchJob(s, req, ctx);
  if (r instanceof LinkUnchanged) return r;
  return { steps: next, effect: r.effect, summary: r.summary };
}

// ---------------------------------------------------------------- 3. helpers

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
    if (old && old.label === req.job.label && old.mark === req.job.mark) return new LinkUnchanged(`${s.step} already runs ${old.label}`);
    if (old && !String(req.reason).includes(old.label)) {
      throw ctx.refuse(`${s.step} runs job ${old.label} (not ended); a relaunch names it in reason`);
    }
  }
  // Step 1: the state before the first launch is kept across relaunches, so a refused relaunch still puts the step back.
  const from = old ? old.from : s.state;
  const job = {};
  for (const k of JOB_KEYS) if (req.job[k] !== undefined) job[k] = req.job[k];
  job.from = from;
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
    if (job.label !== end.label) throw ctx.refuse(`${s.step} runs job ${job.label}, not ${end.label}`);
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
  s.job = { ...job, ended: true, ended_at: end.at };
  if (end.outcome !== undefined) s.job.outcome = end.outcome;
  s.state = end.state;
  return {
    effect: { step: s.step, from: prev, to: end.state, job: end.label, ended: true },
    summary: `\`${s.step}\`: ${prev} -> ${end.state} (job ${end.label} ended)`,
  };
}
