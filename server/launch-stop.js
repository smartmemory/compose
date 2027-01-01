/**
 * launch-stop.js: stop a job that was started through "Start a filed unit" (A08-G1), and list the started jobs.
 *   GET  /api/launch/jobs   the starts that count, each with what is known of its job
 *   POST /api/launch/stop   {request}   stops the job of exactly that start
 *   POST /api/launch/give-up {request}   a person looked and says that this start does not run; starts and stops nothing
 * Compose signals nothing itself. The launcher's own stop does it, and only while the random mark this start got from the launcher
 * still names the job. What is answered is what the job's record and the program list say afterwards, not what the launcher prints.
 */
import { join } from 'node:path';
import { buildStopArgv } from '../lib/launch-scope.js';
import { jobAlive } from '../lib/job-life.js';
import { launchReceipts, machineId, REQUEST_ID } from '../lib/roadmap-launch-receipts.js';
import { liveReceipts } from '../lib/roadmap-dispatch.js';
import { giveUp, jobRecords, launching, stepLeft } from './launch-attempts.js';

export const LAUNCH_JOBS_ROUTE = '/api/launch/jobs';
export const LAUNCH_STOP_ROUTE = '/api/launch/stop';
export const LAUNCH_GIVE_UP_ROUTE = '/api/launch/give-up';

const refuse = (words, status = 409) => Object.assign(Error(`Nothing was stopped. ${words}`), { status });
const FLEET = 'Look for the job in Fleet.';

// 1. Which job ----------------------------------------------------------------------------------------------------------

/** Is this record the job of a start whose answer was lost? Every fact the claim holds must match. */
const provenBy = (receipt) => (job) => job.label === receipt.label && job.session === receipt.lane &&
  Boolean(receipt.briefSha256) && job.brief_sha256 === receipt.briefSha256 && job.started_ts >= Date.parse(receipt.at) / 1000;

function records(unitsDir, unit) {
  try { return jobRecords(join(unitsDir, unit)); } catch (error) {
    console.warn(`[launch-stop] ${unit}: a job record cannot be read (${error.code ?? error.message})`);
    throw refuse(`A job record of ${unit} cannot be read, so nobody can tell which job to stop. ${FLEET} Stop it in the terminal where it runs.`);
  }
}

/** The record of the job this start made, by its mark; without an answer, by every fact of the claim. Throws when neither proves it. */
function ownJob(receipt, unitsDir, programs) {
  const { unit } = receipt;
  if (receipt.state === 'refused') throw refuse(`The start of ${unit} was refused, so there is no job to stop.`);
  if (receipt.bound && receipt.state !== 'accepted') throw refuse('Check this request on its original executor before stopping a job.');
  if (receipt.machine !== machineId()) throw refuse(`${unit} was started on another computer or by an older Compose. Stop it on that computer.`);
  const jobs = records(unitsDir, unit);
  if (receipt.state === 'accepted') {
    const own = receipt.mark && jobs.find((job) => job.label === receipt.job && job.mark === receipt.mark);
    if (own) return own;
    throw refuse(`The record of ${unit} does not name the job that was started here, so another job could be hit. ${FLEET} Stop it in the terminal where it runs.`);
  }
  const own = jobs.filter(provenBy(receipt));
  if (own.length === 1) return own[0];
  if (launching(programs, unit)) throw refuse(`${unit} is still being started. Wait a moment, then stop it.`);
  throw refuse(`The start of ${unit} got no answer, and no job on this computer is proven to be its job. ${FLEET} If it runs, stop it in the terminal where it runs.`);
}

// 2. The stop -----------------------------------------------------------------------------------------------------------

/** What the job's own record says now that it no longer runs. */
function over(receipt, end, cfg) {
  const { unit, request } = receipt;
  const left = stepLeft(receipt, end, cfg);
  const rest = left ? ` ${left}` : '';
  return end === 'stopped' ? { unit, request, state: 'stopped', message: `${unit} was stopped.${rest}` }
    : { unit, request, state: 'ended', message: `${unit} had already ended${end === 'failed' ? ' with an error' : ''}. Nothing had to be stopped.${rest}` };
}

async function stopJob(receipt, ctx) {
  const { unit } = receipt;
  const read = () => {
    const programs = ctx.programs();
    if (!programs) throw refuse(`The list of running programs cannot be read, so nobody can tell whether ${unit} runs. Try again.`);
    return programs;
  };
  const programs = read();
  const job = ownJob(receipt, ctx.cfg.unitsDir, programs);
  if (!jobAlive(programs, job)) return over(receipt, job.end, ctx.cfg);
  const result = await ctx.execute(buildStopArgv(job, ctx.cfg));
  const after = ctx.programs();
  if (after && !jobAlive(after, job))
    return over(receipt, records(ctx.cfg.unitsDir, unit).find((r) => r.label === job.label && r.mark === job.mark)?.end, ctx.cfg);
  console.warn(`[launch-stop] ${unit}: the launcher answered ${result.code} and the job is not proven to be over`);
  throw Object.assign(Error(after ? `${unit} still runs. The stop did not end all of it. Try again in a moment, or stop it in the terminal where it runs.`
    : `The stop of ${unit} was asked for, but the list of running programs cannot be read. Look at Fleet, then try again.`), { status: 409 });
}

// 3. Routes -------------------------------------------------------------------------------------------------------------

/** The starts that count, newest first, with what is known of each job. */
function startedJobs(root, ctx) {
  const { outcomes } = ctx.attempts(root);
  return liveReceipts(launchReceipts(root)).map((r) => {
    return { request: r.request, unit: r.unit, at: r.at, job: r.job ?? r.label ?? null, session: r.session ?? r.lane ?? null, ...outcomes[r.request] };
  });
}

export function attachLaunchStop(app, ctx, rootOf) {
  const running = new Map(); // two presses share one stop
  const answer = (handler) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await handler(req)); } catch (error) {
      if (!error.status) console.warn(`[launch-stop] ${error.code ?? error.message}`);
      res.status(error.status ?? 409).json({ error: error.status ? error.message : 'The started jobs of this workspace cannot be read. Nothing was stopped. Try again.' });
    }
  };
  app.get(LAUNCH_JOBS_ROUTE, answer((req) => ({ jobs: startedJobs(rootOf(req), ctx) })));
  /** The one start the page names, and nothing else in the request. */
  const named = (req) => {
    const root = rootOf(req);
    const { request, ...rest } = req.body ?? {};
    if (typeof request !== 'string' || !REQUEST_ID.test(request) || Object.keys(rest).length) throw refuse('The page did not name one start.', 400);
    const receipt = launchReceipts(root).find((r) => r.request === request);
    if (!receipt) throw refuse('This start is not known in this workspace. Reload the page.', 404);
    return { root, request, receipt };
  };
  app.post(LAUNCH_GIVE_UP_ROUTE, ctx.guard, answer((req) => {
    const { root, receipt } = named(req);
    if (receipt.state === 'refused') throw refuse(`The start of ${receipt.unit} was refused, so it can be tried again already.`);
    try {
      const said = giveUp(root, ctx.cfg.unitsDir, receipt, ctx.programs);
      const left = stepLeft(receipt, 'given up', ctx.cfg);
      return left ? { ...said, message: `${receipt.unit} does not run. ${left}` } : said;
    } finally { ctx.changed?.(); }
  }));
  app.post(LAUNCH_STOP_ROUTE, ctx.guard, answer(async (req) => {
    const { request, receipt } = named(req);
    if (!running.has(request)) running.set(request, stopJob(receipt, ctx).finally(() => { running.delete(request); ctx.changed?.(); }));
    return running.get(request);
  }));
}
