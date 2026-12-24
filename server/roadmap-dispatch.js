import { ownership } from '../lib/roadmap-reader/membership.js';
// Workspace-bound planning client for the existing local ops launcher.
import { realpathSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { hash } from '../lib/roadmap-journal.js';
import { writableProjects } from '../lib/roadmap-service.js';
import { nothingStarted, readActivity } from '../lib/roadmap-activity.js';
import { openLocalWork } from '../lib/work-control-host.js';
import { laneBusy, launchReview, entryHold, executionLinks, liveReceipts, deliveryHold, fileHold, occupiedKeys, provenRows, resourceHold, runningFeatures } from '../lib/roadmap-dispatch.js';
import { launchReceipts, claimStart, finishStart, keepRefusal, noteUnclearAnswer } from '../lib/roadmap-launch-receipts.js';
import { requestStatus } from '../lib/build-start-receipts.js';
import { buildArgv, planWords, parseLauncherResult, matchesTarget } from '../lib/launch-scope.js';
import { resolveFleetReaders, readStratum } from './fleet-routes.js';

function workspace(req, cfg) {
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id || realpathSync(root) !== realpathSync(cfg.cwd))
    throw Error('This workspace has no bound ops launcher');
  return realpathSync(root);
}

function checkFeature(data, body, root, entries, settled) {
  const work = openLocalWork(root, { system: true });
  const handoffs = work && { roadmapProject: work.roadmapProject, records: work.monitoring().records };
  const links = executionLinks(data, handoffs ?? {}, entries);
  const choices = links.byWork.get(body.unit);
  const feature = body.feature ?? (choices?.size === 1 ? [...choices][0] : null);
  const row = data.features.find((r) => r.id === feature);
  if (!row || !writableProjects(root, data).includes(row.project))
    throw Error('No authorized project for this feature');
  const rules = ownership(root);
  rules.assert(row.id);
  if (row.depends_on.some(id => rules.reason(id)))
    throw Error('Verify prerequisites in their owning workspaces before launching');
  const records = new Map([...data.features, ...data.references].map((f) => [f.id, f]));
  const waits = row.depends_on.flatMap((id) => {
    const dep = records.get(id);
    if (!dep || dep.ambiguous || dep.invalidRecord) return [id + ' (its record cannot be read, so nobody can tell whether it is finished)'];
    return ['COMPLETE', 'DONE', 'LANDED', 'SHIPPED'].includes(dep.status) ? [] : [id + ' (not finished yet)'];
  });
  if (waits.length) throw Error('Waits for ' + waits.join(', '));
  // Check every disputed observation, including units beyond the ten displayed examples.
  let unresolved = false;
  const receipts = launchReceipts(root);
  const ended = new Set(receipts.filter((r) => settled.has(r.request)).map((r) => r.unit));
  const activity = readActivity(root, data, Date.now(), (unit, kind) => {
    if (
      !ended.has(unit) &&
      (unit === body.unit || links.byFeature.get(row.id)?.has(unit)) &&
      ['running', 'requested', 'queued'].includes(kind)
    )
      unresolved = true;
  });
  const rows = provenRows(activity.rows, receipts, settled);
  const occupancy = occupiedKeys(data, links, rows);
  const sharedFile = (starts) => fileHold(data, row, runningFeatures(rows, starts, settled));
  const hold = deliveryHold(row, links, rows) || resourceHold(row.id, occupancy) || sharedFile(receipts);
  if (hold) throw Error(hold);
  if (activity.replayError || (activity.coverage === 'unknown' && !(activity.status === 'unavailable' && nothingStarted(root, settled))))
    throw Error('The history of started jobs cannot be read, so nobody can tell what already runs. ' +
      'Check that Compose can open the project folder, then try again.');
  if (unresolved || activity.invalid) throw Error('An unverified attempt needs review');
  return { row, links, sharedFile, member: rules.member, review: launchReview(data, row, occupancy.active) };
}

async function authorize(root, body, env, entries, entry, settled) {
  const fleet = await readStratum(resolveFleetReaders(env), env);
  if (!Number.isInteger(fleet.max) || fleet.count !== fleet.jobs.length || fleet.count >= fleet.max)
    throw Error('No confirmed free fleet slot');
  const busy = fleet.jobs.find((j) => j.session === entry.lane || j.label === entry.label);
  if (busy) throw Error(laneBusy(entry.lane, busy.label));
  const data = projectRoadmap(capture(root).data);
  if (data.workspace !== body.workspace || (body.revision !== undefined && data.revision !== body.revision))
    throw Error('Roadmap changed. Reload before starting.');
  const { row, links, sharedFile, member, review } = checkFeature(data, body, root, entries, settled);
  const hold = entryHold(entry, row.id, links);
  if (hold) throw Error(hold);
  return { workspace: data.workspace, revision: data.revision, feature: row.id, member, review, sharedFile, requirements: row.build_requirements };
}

/** Another start on the same lane still has no answer: name it and say what is known. */
const laneWait = (attempts, { unit }) => `Waits for the last start of ${unit}. ${attempts.of(unit).why}`;

async function proposal(root, body, ctx, target) {
  const { cfg, load, env } = ctx;
  const attempts = ctx.attempts(root);
  const { entries, sources } = await load(attempts);
  if (!sources.readable) throw Error('Unit queue is incomplete');
  const matches = entries.filter((e) => (target ? matchesTarget(e, target) : e.id === body.unit));
  if (!matches.length) throw Object.assign(
    Error('This unit is not on the list of work that can be started. It may be finished, withdrawn or filed under another name. Read the list again.'), { status: 404 });
  if (matches.length !== 1) throw Error('Ambiguous launch target');
  const [entry] = matches;
  if (!entry.launchable) throw Error(entry.why || 'Unit unavailable');
  if (body.unit && body.unit !== entry.id) throw Error('Launch target changed');
  const unanswered = attempts.waiting.find((r) => r.unit !== entry.id && r.lane === entry.lane);
  if (unanswered) throw Error(laneWait(attempts, unanswered));
  const { settled } = attempts;
  let binding;
  if (body.standalone) {
    if (
      entry.roadmapId ||
      entry.features?.length ||
      ownership(root).member ||
      existsSync(root + '/.compose/compose.json') ||
      existsSync(root + '/.compose/roadmap-portfolio.json')
    )
      throw Error('A bound roadmap is required');
    if (entry.workKind === 'author' && entry.hold?.decision !== 'pass')
      throw Error(entry.hold?.line || 'Cadence clearance unavailable');
    binding = { workspace: 'standalone', revision: null, feature: entry.id };
  } else binding = await authorize(root, { ...body, unit: entry.id }, env, entries, entry, settled);
  const sibling = attempts.waiting.find((r) => r.unit !== entry.id && r.feature === binding.feature);
  if (sibling) throw Error(laneWait(attempts, sibling));
  // The unit's own prerequisites, beside those of its feature. All are finished here: an open one made the entry not launchable.
  const own = entry.prerequisites.map(({ id }) => ({ id, status: 'finished' }));
  if (binding.review) binding.review.prerequisites = [...binding.review.prerequisites, ...own];
  const content = await ctx.brief(entry.id);
  if (!content || hash(content) !== entry.approvalBrief) throw Error('Launch brief changed. Preview again.');
  const briefSha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const argv = buildArgv(entry, cfg, briefSha256);
  const words = planWords(entry, argv);
  Object.assign(words, binding.review ? { review: binding.review, revision: binding.revision } : { prerequisites: own });
  if (entry.retry) words.retry = entry.retry;
  const summary = {
    ...(entry.retry && { retryOf: entry.retry.of }),
    ...(binding.review && { review: binding.review }),
    workspace: binding.workspace,
    revision: binding.revision,
    feature: binding.feature,
    label: entry.label,
    ...(body.standalone ? { standalone: true } : {}),
    unit: entry.id,
    model: entry.model,
    lane: entry.lane,
    wave: words.wave,
    briefSha256,
    request: body.request ?? randomUUID(),
    expires: body.expires ?? Date.now() + PREVIEW_MS,
  };
  const digest = hash([
    summary,
    argv,
    content,
    entry.roadmapId,
    entry.features,
    entry.hold?.decision,
    entry.prerequisites,
    binding.requirements,
    entry.approvalWave,
    ...(binding.member ? [binding.member] : []),
  ]);
  return { summary: { ...summary, digest }, argv, words, entry, settled, sharedFile: binding.sharedFile };
}

const PREVIEW_MS = 120000;
const clock = (at) => new Date(at).toTimeString().slice(0, 5);

/** The start of the same unit that was made after this preview was opened, or undefined. */
const madeMeanwhile = (root, { unit, expires }) =>
  liveReceipts(launchReceipts(root)).find((r) => r.unit === unit && Date.parse(r.at) >= expires - PREVIEW_MS);

/** An approval that is held before the launcher is asked: say who was first, and keep the refusal with its reason. */
function heldApproval(root, input, error) {
  const first = madeMeanwhile(root, input);
  if (first) error = Error(`Another approval already started ${input.unit} at ${clock(first.at)}${first.job ? `, as job ${first.job}` : ''}. Nothing was started twice.`);
  const reason = error.code ? 'The checks before the start could not be read' : String(error.message).slice(0, 600);
  try { keepRefusal(root, input, reason); } catch (e) {
    console.warn(`[launch] ${input.unit}: the refusal is not kept in the list of starts (${e.code ?? e.message})`);
  }
  return error;
}

const matchesSummary = (job, s) => job.briefSha256 === s.briefSha256 && job.label === s.label && job.session === s.lane;

async function start(root, input, ctx) {
  const previous = launchReceipts(root).find((r) => r.request === input.request);
  if (previous) {
    if (
      previous.digest !== input.digest ||
      previous.workspace !== input.workspace ||
      previous.feature !== input.feature ||
      previous.unit !== input.unit
    )
      throw Error('Start request changed');
    return previous;
  }
  let summary, argv, settled, sharedFile;
  if (!Number.isSafeInteger(input.expires) || input.expires < Date.now() || input.expires > Date.now() + PREVIEW_MS)
    throw Object.assign(Error('Preview expired. Check readiness again.'), { notSubmitted: true });
  try {
    ({ summary, argv, settled, sharedFile } = await proposal(root, input, ctx));
    if (summary.digest !== input.digest || summary.expires < Date.now())
      throw Error('The launch plan changed. Choose again.');
  } catch (error) {
    // Only a failed preflight is known not to have reached the launcher.
    // A lost answer or an error after claiming work remains unconfirmed.
    throw Object.assign(heldApproval(root, input, error), { notSubmitted: true });
  }
  let launched;
  let same;
  try { same = claimStart(root, summary, { settled, held: sharedFile, launch: () => { launched = ctx.execute(argv); } }); } catch (error) {
    // Another Compose was faster. Without a claim of our own the launcher was not asked.
    if (launched || launchReceipts(root).some((r) => r.request === input.request)) throw error;
    throw Object.assign(heldApproval(root, input, error), { notSubmitted: true });
  }
  if (same) return same;
  const result = await launched;
  const answer = parseLauncherResult(result);
  const said = result.code === 0 || String(result.stdout ?? '').trim();
  if (said && !answer.confirmed && !(answer.ok && matchesSummary(answer.job, summary))) noteUnclearAnswer(root, input.request);
  if (answer.ok) {
    if (answer.job.briefSha256 !== summary.briefSha256)
      throw Error('Brief version unconfirmed. Check the pending receipt before retrying.');
    if (answer.job.label !== summary.label || answer.job.session !== summary.lane)
      throw Error('Launcher identity mismatch. Check the pending receipt.');
    return finishStart(root, input.request, {
      state: 'accepted',
      verifiedBrief: answer.job.briefSha256,
      ...(answer.job.mark && { mark: answer.job.mark }),
      job: answer.job.label,
      session: answer.job.session,
      account: answer.job.account,
    });
  }
  if (answer.confirmed)
    return finishStart(root, input.request, { state: 'refused', reason: answer.refusal.reason, code: result.code });
  return launchReceipts(root).find((r) => r.request === input.request);
}

// The original filed-unit client sends only the target and an opaque approval digest.
// Evicting a preview requires a new confirmation. Execution claims survive server restarts.
export function filedPlans(ctx) {
  const approvals = new Map();
  function binding(req) {
    if (!req.workspace && ctx.standalone) return { root: realpathSync(ctx.cfg.cwd), body: { standalone: true } };
    return { root: workspace(req, ctx.cfg), body: { workspace: req.workspace.id } };
  }
  return {
    async list(req) {
      const { root } = binding(req);
      const attempts = ctx.attempts(root);
      const list = await ctx.load(attempts);
      const { waiting } = attempts;
      for (const entry of list.entries) {
        const other = waiting.find(r => r.unit !== entry.id && r.lane === entry.lane);
        if (other && entry.launchable) Object.assign(entry, { launchable: false, why: laneWait(attempts, other) });
      }
      list.settled = [...attempts.settled];
      list.outcomes = attempts.outcomes;
      return list;
    },
    async preview(req, target) {
      const { root, body } = binding(req);
      const { summary, entry, words, argv } = await proposal(root, body, ctx, target);
      if (approvals.size >= 256) approvals.delete(approvals.keys().next().value);
      approvals.set(summary.digest, { summary, root, target });
      return { entry, words, argv: argv.slice(1), planHash: summary.digest,
        workspace: summary.workspace, request: summary.request, feature: summary.feature, expires: summary.expires };
    },
    async launch(req, target, digest) {
      const { root, body } = binding(req);
      const saved = approvals.get(digest);
      if (!saved) {
        await proposal(root, body, ctx, target);
        throw Error('Preview expired. Choose again.');
      }
      if (
        saved.root !== root ||
        hash(saved.target) !== hash(target) ||
        saved.summary.workspace !== (body.workspace ?? 'standalone') ||
        !!saved.summary.standalone !== !!body.standalone
      )
        throw Error('Start request changed');
      const receipt = await ctx.exclusive(() => start(root, saved.summary, ctx));
      const { unit } = receipt;
      if (receipt.state === 'accepted')
        return { ok: true, unit, request: receipt.request, job: {
          label: receipt.job, session: receipt.session, account: receipt.account,
          briefSha256: receipt.verifiedBrief, mark: receipt.mark,
        } };
      if (receipt.state === 'refused')
        return { ok: false, unit, refusal: { reason: receipt.reason, code: receipt.code } };
      throw Error('Start pending. Check the receipt before retrying.');
    },
  };
}

// wave_plan.settings uses a positive integer and falls back to three.
// Report the origin separately. A cap is not a count of unclaimed places.
export async function waveLimit({cfg, env}) {
  try {
    const file = env.CADENCE_LIST_CONFIG || join(cfg.scriptsDir,'cadence_list.json');
    const {wave_concurrency: max} = JSON.parse(await readFile(file, 'utf8'));
    if (Number.isSafeInteger(max) && max > 0) return {max, source:'configured'};
  } catch { /* The launcher handles an unreadable file as a default. */ }
  return {max:3,source:'default'};
}

export function attachRoadmapDispatch(app, ctx) {
  const route = '/api/roadmap/execution';
  // Independent of the queue, fleet, preview cache and launcher process.
  app.get(route + '/status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const root = workspace(req, ctx.cfg);
      if (Object.keys(req.query).some(k => k !== 'request')) return res.status(400).json({ error: 'Expected only request' });
      res.json(requestStatus(root, req.workspace.id, req.query.request));
    } catch (error) {
      if (error.message === 'Invalid launch request ID') return res.status(400).json({ error: error.message });
      res.status(409).json({ error: 'Launch receipt unavailable in this workspace. Check the original request.' });
    }
  });
  let reading;
  app.get(route, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const root = workspace(req, ctx.cfg);
      // Share only overlapping reads. Approval and start always read the launcher again.
      reading ??= (async () => {
        const attempts = ctx.attempts(root);
        return { ...await ctx.load(attempts), settled: [...attempts.settled], outcomes: attempts.outcomes };
      })().finally(() => {
        reading = null;
      });
      const { entries, sources, disputes, settled, outcomes } = await reading;
      res.json({
        workspace: req.workspace.id,
        waveLimit: await waveLimit(ctx),
        at: new Date().toISOString(),
        entries,
        complete: sources.readable === true,
        disputed: sources.disputed,
        disputes,
        receipts: launchReceipts(root),
        settled,
        outcomes,
      });
    } catch {
      res.status(409).json({ error: 'No current launch reading for this workspace' });
    }
  });
  for (const op of ['preview', 'start'])
    app.post(route + '/' + op, ctx.guard, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        const root = workspace(req, ctx.cfg),
          body = req.body;
        const fields = [
          'workspace',
          'revision',
          'feature',
          'unit',
          ...(op === 'start' ? ['request', 'expires', 'digest'] : []),
        ];
        if (
          !body ||
          body.workspace !== req.workspace.id ||
          Object.keys(body).some((k) => !fields.includes(k)) ||
          fields.some((k) => k !== 'expires' && (typeof body[k] !== 'string' || !body[k]))
        )
          throw Error('Invalid start request');
        if (op === 'preview') {
          const { summary, words } = await proposal(root, body, ctx);
          return res.json({ summary, words });
        }
        return res.json(await ctx.exclusive(() => start(root, body, ctx)));
      } catch (error) {
        return res.status(409).json({
          ...(error.notSubmitted && { notSubmitted: true }),
          error: error.code ? 'Execution checks unavailable. Check the receipt before retrying.' : error.message,
        });
      }
    });
}
