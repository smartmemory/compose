/**
 * launch-attempts.js: does the last start of a unit still run? Only a proof lets it be tried again, never the time that went by.
 *
 * The proof is one reading of this computer's program list, taken while no Compose can start anything (the start ledger's lock is
 * held, and a claim and its launcher are made under that same lock), then the job records in the unit's folder:
 *   - a launcher for the unit is in the list            -> running
 *   - a job record whose process group is in the list   -> running
 *   - every job record has ended                        -> gone
 *   - no answer, no launcher left, no job record        -> gone: a launcher that dies before it wrote the record starts nothing
 *     (the job waits for its launcher's word and gives up when the launcher is gone: detach_job.py, "go pipe")
 *   - no trace of a job here, but the launcher did answer -> unproven, until a person looked and says that it does not run (`giveUp`)
 *   - anything else                                     -> unproven, with what to check and the way on
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { jobAlive, jobExit, readPrograms } from '../lib/job-life.js';
import { giveBackStep, wavePlanCommand, waveStepState } from '../lib/launch-scope.js';
import { liveReceipts } from '../lib/roadmap-dispatch.js';
import { givenUp, launchReceipts, machineId, noteGivenUp, unclearAnswer, withStartLedger } from '../lib/roadmap-launch-receipts.js';

const WAY_ON = 'Look for it in Fleet. If it runs, wait for its end. If it does not, start it again from the command line.';

const SAY_SO = 'Look for it in Fleet. If it runs, wait for its end. If it does not, choose "It does not run" at this start, then it can be tried again.';
const SAY_SO_STEP = 'Look for it in Fleet. If it runs, wait for its end. If it does not, choose "It does not run" at this start: Compose then says how its step is freed.';

/** A launcher at work for this unit, whoever called it: it names the unit, or a file in the unit's folder. */
export const launching = (programs, unit) => programs.some(({ command }) => {
  const words = command.split(/\s+/);
  return words.some((word, i) => word === '--queue-unit' && words[i + 1] === unit) ||
    (/(detach_job|wave_plan)\.py/.test(command) && command.includes(`/units/${unit}/`));
});

export { readPrograms };

/** The job records of a unit's folder, each with its last word as `end`. Throws when one cannot be read. */
export function jobRecords(folder) {
  let names;
  try { names = readdirSync(folder).filter((n) => n.endsWith('.job.json')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.map((name) => {
    const job = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    const label = name.slice(0, -'.job.json'.length);
    if (job.label !== label || !Number.isSafeInteger(job.pid) || job.pid < 2 || !Number.isFinite(job.started_ts) || !job.mark) throw Error('Invalid job record');
    return { ...job, end: jobExit(folder, label)?.end ?? null };
  });
}

/**
 * What is left to do after the job of a wave step is over: the launcher keeps the step as taken until it is told how it went, so
 * nobody may call it free before (C9-G08-2). Null for any other start, while the job may run, and once the step is given back.
 */
export function stepLeft({ wave: name, unit, job, label }, end, cfg) {
  const [wave, step] = String(name ?? '').split(' / ');
  if (!step || !end || !cfg?.claimsDir) return null;
  try {
    const claims = JSON.parse(readFileSync(join(cfg.claimsDir, `${wave}.json`), 'utf8'));
    const claim = claims.claims?.[step];
    if (!['launching', 'launched'].includes(claim?.status) || (claim.label && claim.label !== (job ?? label))) return null;
    let run = null;
    try { run = JSON.parse(readFileSync(join(cfg.stratumRoot, `${claims.run_id}.json`), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (run && waveStepState({ claims, run, step }).state === 'ready') return null; // handed out anew: the old claim holds nothing
  } catch (error) { console.warn(`[launch] ${unit}: the record of ${wave} cannot be read (${error.code ?? error.message}), so its step counts as taken`); }
  return `It is a step of a wave, and ${giveBackStep(wave, step, { command: wavePlanCommand(cfg), end })}`;
}

function judge(root, unitsDir, receipt, programs) {
  const { unit, state, request } = receipt;
  // Bound requests require their own executor's terminal evidence, even after a host restart.
  if (receipt.bound && receipt.jobResult?.recorded) {
    const {outcome,retired,at} = receipt.jobResult;
    return {state:'gone',at,end:outcome==='cancelled'?'stopped':outcome==='succeeded'?'ended':'failed',
      ...(!retired && {why:outcome==='cancelled' ? 'Retire this cancelled assignment before a new approval.' :
        'Check the returned result and its review before doing more work.'})};
  }
  if (receipt.bound) return { state: 'unproven', why: 'Check the original executor result for request ' + request + '.' };
  const unproven = (reason) => ({ state: 'unproven', why: `${reason}, so nobody can tell whether the last start still runs. ${WAY_ON} (Request ${request})` });
  // Nothing of this start is to be found on this computer, so the word of a person who looked is what is missing.
  const noTrace = (reason) => (givenUp(root, request) ? { state: 'gone', end: 'given up', at: receipt.at }
    : { state: 'unproven', canGiveUp: true, why: `${reason}, so nobody can tell whether the last start still runs. ${receipt.wave ? SAY_SO_STEP : SAY_SO} (Request ${request})` });
  if (!programs) return unproven('The list of running programs cannot be read');
  if (launching(programs, unit)) return { state: 'running', why: 'The last start is still being made. Wait for its answer, then check again.' };
  let jobs;
  try { jobs = jobRecords(join(unitsDir, unit)); } catch { return unproven('A job record of this unit cannot be read'); }
  if (jobs.some((job) => jobAlive(programs, job))) return { state: 'running', why: 'The last start still runs.' + (receipt.wave ? '' : ' It can be tried again when it has ended.') };
  const here = receipt.machine === machineId();
  if (jobs.some((job) => !job.end) && !here) return unproven('The last start was made on another computer or by an older Compose, and it left no result');
  const at = Date.parse(receipt.at) / 1000;
  const own = jobs.filter((job) => (state === 'accepted' ? job.label === receipt.job : job.started_ts >= at));
  if (!own.length) {
    if (!here) return unproven('The last start left no job record, and it was made on another computer or by an older Compose');
    if (state === 'accepted') return noTrace('The job record of the last start is missing');
    if (unclearAnswer(root, request)) return noTrace('The launcher gave an answer that cannot be read');
    return { state: 'gone', end: 'never started', at: receipt.at };
  }
  const last = own.reduce((a, b) => (b.started_ts > a.started_ts ? b : a));
  return { state: 'gone', end: last.end ?? 'ended without a result', at: receipt.at };
}

/**
 * A person looked for the job of this start and says that it does not run. Compose looks once more, while nobody can start anything,
 * and keeps the word only when it finds no trace of a job either. It starts nothing: the unit can then be tried again, once.
 */
export function giveUp(root, unitsDir, receipt, programs) {
  return withStartLedger(root, (dir) => {
    const current = launchReceipts(root).find(row => row.request === receipt.request);
    if (current?.bound) throw Object.assign(Error('Check the original executor result.'), { status: 409 });
    const now = judge(root, unitsDir, receipt, programs());
    if (now.state !== 'gone' && !now.canGiveUp) throw Object.assign(Error(now.why), { status: 409 });
    if (now.canGiveUp) noteGivenUp(dir, receipt.request);
    return { unit: receipt.unit, request: receipt.request, state: 'gone', message: `${receipt.unit} can be tried again.` };
  });
}

/**
 * The starts that still count, each judged once and only when asked for.
 * `of(unit)`: `{state: 'gone'|'running'|'unproven', why, end, at, receipt, tries}` or undefined (never started from here).
 * `settled`: the requests proven not to run; `waiting`: the unanswered ones that are not proven.
 */
export function readAttempts(root, unitsDir, programs = readPrograms, cfg = {}) {
  const receipts = launchReceipts(root);
  const live = liveReceipts(receipts);
  let list;
  const running = () => (list ??= { programs: withStartLedger(root, () => programs()) }).programs;
  const memo = new Map();
  const of = (unit) => {
    const receipt = live.find((r) => r.unit === unit);
    if (!receipt) return undefined;
    if (!memo.has(unit)) memo.set(unit, { ...judge(root, unitsDir, receipt, receipt.bound ? null : running()), receipt,
      tries: receipts.filter((r) => r.unit === unit && r.state !== 'refused').length });
    return memo.get(unit);
  };
  const gone = (r) => of(r.unit).state === 'gone';
  return {
    of,
    get settled() { return new Set(live.filter(gone).map((r) => r.request)); },
    /** What is known of every start that counts: `{request: {state: 'running'|'gone'|'unproven', end, canGiveUp, left}}`, for the screens. `left` = its wave step is still taken, and what frees it. */
    get outcomes() {
      return Object.fromEntries(live.map((r) => {
        const { state, end, canGiveUp } = of(r.unit);
        const left = stepLeft(r, end, cfg);
        return [r.request, { state, ...(end && { end }), ...(canGiveUp && { canGiveUp }), ...(left && { left }) }];
      }));
    },
    get waiting() { return live.filter((r) => r.state === 'pending' && !gone(r)); },
  };
}
