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
 *   - anything else                                     -> unproven, with what to check and the way on
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { jobAlive, readPrograms } from '../lib/job-life.js';
import { liveReceipts } from '../lib/roadmap-dispatch.js';
import { launchReceipts, machineId, unclearAnswer, withStartLedger } from '../lib/roadmap-launch-receipts.js';

const WAY_ON = 'Look for it in Fleet. If it runs, wait for its end. If it does not, start it again from the command line.';

/** A launcher at work for this unit, whoever called it: it names the unit, or a file in the unit's folder. */
const launching = (programs, unit) => programs.some(({ command }) => {
  const words = command.split(/\s+/);
  return words.some((word, i) => word === '--queue-unit' && words[i + 1] === unit) ||
    (/(detach_job|wave_plan)\.py/.test(command) && command.includes(`/units/${unit}/`));
});

export { readPrograms };

/** The job's own last word: 'ended', 'stopped', 'failed' or null (it never wrote one). */
function lastWord(folder, label) {
  let text;
  try { text = readFileSync(join(folder, label + '.exit'), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const code = /^(-?\d+|aborted|stopped)\s+\d+/.exec(text)?.[1];
  return !code ? null : code === '0' ? 'ended' : ['aborted', 'stopped'].includes(code) ? 'stopped' : 'failed';
}

function jobRecords(folder) {
  let names;
  try { names = readdirSync(folder).filter((n) => n.endsWith('.job.json')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.map((name) => {
    const job = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    const label = name.slice(0, -'.job.json'.length);
    if (job.label !== label || !Number.isSafeInteger(job.pid) || job.pid < 2 || !Number.isFinite(job.started_ts) || !job.mark) throw Error('Invalid job record');
    return { ...job, end: lastWord(folder, label) };
  });
}

function judge(root, unitsDir, receipt, programs) {
  const { unit, state, request } = receipt;
  const unproven = (reason) => ({ state: 'unproven', why: `${reason}, so nobody can tell whether the last start still runs. ${WAY_ON} (Request ${request})` });
  if (!programs) return unproven('The list of running programs cannot be read');
  if (launching(programs, unit)) return { state: 'running', why: 'The last start is still being made. Wait for its answer, then check again.' };
  let jobs;
  try { jobs = jobRecords(join(unitsDir, unit)); } catch { return unproven('A job record of this unit cannot be read'); }
  if (jobs.some((job) => jobAlive(programs, job))) return { state: 'running', why: 'The last start still runs. It can be tried again when it has ended.' };
  const here = receipt.machine === machineId();
  if (jobs.some((job) => !job.end) && !here) return unproven('The last start was made on another computer or by an older Compose, and it left no result');
  const at = Date.parse(receipt.at) / 1000;
  const own = jobs.filter((job) => (state === 'accepted' ? job.label === receipt.job : job.started_ts >= at));
  if (!own.length) {
    if (state === 'accepted') return unproven('The job record of the last start is missing');
    if (unclearAnswer(root, request)) return unproven('The launcher gave an answer that cannot be read');
    if (!here) return unproven('The last start got no answer, and it was made on another computer or by an older Compose');
    return { state: 'gone', end: 'never started', at: receipt.at };
  }
  const last = own.reduce((a, b) => (b.started_ts > a.started_ts ? b : a));
  return { state: 'gone', end: last.end ?? 'ended without a result', at: receipt.at };
}

/**
 * The starts that still count, each judged once and only when asked for.
 * `of(unit)`: `{state: 'gone'|'running'|'unproven', why, end, at, receipt, tries}` or undefined (never started from here).
 * `settled`: the requests proven not to run; `waiting`: the unanswered ones that are not proven.
 */
export function readAttempts(root, unitsDir, programs = readPrograms) {
  const receipts = launchReceipts(root);
  const live = liveReceipts(receipts);
  let list;
  const running = () => (list ??= { programs: withStartLedger(root, () => programs()) }).programs;
  const memo = new Map();
  const of = (unit) => {
    const receipt = live.find((r) => r.unit === unit);
    if (!receipt) return undefined;
    if (!memo.has(unit)) memo.set(unit, { ...judge(root, unitsDir, receipt, running()), receipt,
      tries: receipts.filter((r) => r.unit === unit && r.state !== 'refused').length });
    return memo.get(unit);
  };
  const gone = (r) => of(r.unit).state === 'gone';
  return {
    of,
    get settled() { return new Set(live.filter(gone).map((r) => r.request)); },
    /** What is known of every start that counts: `{request: {state: 'running'|'gone'|'unproven', end}}`, for the screens. */
    get outcomes() {
      return Object.fromEntries(live.map((r) => { const { state, end } = of(r.unit); return [r.request, { state, ...(end && { end }) }]; }));
    },
    get waiting() { return live.filter((r) => r.state === 'pending' && !gone(r)); },
  };
}
