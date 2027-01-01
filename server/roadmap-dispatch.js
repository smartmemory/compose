// Workspace-bound planning client for the existing local ops launcher.
import { realpathSync } from 'node:fs';
import { hostname } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { hash } from '../lib/roadmap-journal.js';
import { liveReceipts } from '../lib/roadmap-dispatch.js';
import { launchReceipts, machineId, claimStart, finishStart, keepRefusal, noteUnclearAnswer } from '../lib/roadmap-launch-receipts.js';
import { requestStatus } from '../lib/build-start-receipts.js';
import { buildArgv, planWords, parseLauncherResult, matchesTarget } from '../lib/launch-scope.js';
import { startReviewed } from '../lib/reviewed-start.js';
import { prepareDispatch, recoverDispatch, dispatchCheck } from './reviewed-dispatch.js';
import { admission } from './launch-admission.js';
export { waveLimit } from './launch-wave-limit.js';

function workspace(req, cfg) {
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id || realpathSync(root) !== realpathSync(cfg.cwd))
    throw Error('This workspace has no bound ops launcher');
  return realpathSync(root);
}

async function proposal(root, body, ctx, target) {
  const { cfg, load } = ctx;
  const attempts = ctx.attempts(root);
  const id = body.unit || (target?.kind === 'unit' && target.id);
  // A launch always has the unit from the approved preview, including a filed wave step.
  // Capture the inputs before the queue, Cadence and fleet reads can race a stop.
  const verify = ctx.reviewedHosts?.size && id ? dispatchCheck(cfg, id) : null;
  const { entries, sources } = await load(attempts, id ? new Set([id]) : undefined);
  if (!sources.readable) throw Error(sources.stamps);
  const matches = entries.filter((e) => (target ? matchesTarget(e, target) : e.id === body.unit));
  if (!matches.length) throw Object.assign(
    Error('This unit is not on the list of work that can be started. It may be finished, withdrawn or filed under another name. Read the list again.'), { status: 404 });
  if (matches.length !== 1) throw Error('Ambiguous launch target');
  const [entry] = matches;
  if (body.unit && body.unit !== entry.id) throw Error('Launch target changed');
  const { settled } = attempts;
  const binding = await admission(root, ctx, entries, attempts).admit(entry, body);
  // The unit's own prerequisites, beside those of its feature. All are finished here: an open one made the entry not launchable.
  const own = entry.prerequisites.map(({ id }) => ({ id, status: 'finished' }));
  const review = binding.review?.();
  if (review) review.prerequisites = [...review.prerequisites, ...own];
  const content = await ctx.brief(entry.id);
  if (!content || hash(content) !== entry.approvalBrief) throw Error('Launch brief changed. Preview again.');
  const briefSha256 = createHash('sha256').update(content, 'utf8').digest('hex');
  const argv = buildArgv(entry, cfg, briefSha256);
  const words = planWords(entry, argv);
  Object.assign(words, review ? { review, revision: binding.revision } : { prerequisites: own });
  // Where it runs and what is taken there now, to read before the approval. The launcher checks its own limits at the start.
  words.machine = hostname();
  if (binding.limits) words.limits = binding.limits;
  if (entry.retry) words.retry = entry.retry;
  const summary = {
    ...(entry.retry && { retryOf: entry.retry.of }),
    ...(review && { review }),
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
    machineId(),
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
  return prepareDispatch(root, ctx, { summary: { ...summary, digest }, argv, words, entry, settled, sharedFile: binding.sharedFile }, verify);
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
      previous.digest !== input.digest || (previous.bound && previous.expires !== input.expires) ||
      previous.workspace !== input.workspace ||
      (previous.revision ?? null) !== (input.revision ?? null) ||
      previous.feature !== input.feature ||
      previous.unit !== input.unit
    )
      throw Error('Start request changed');
    if (previous.bound) return recoverDispatch(root, ctx, input);
    return previous;
  }
  let summary, argv, settled, sharedFile, reviewed;
  if (!Number.isSafeInteger(input.expires) || input.expires < Date.now() || input.expires > Date.now() + PREVIEW_MS)
    throw Object.assign(Error('Preview expired. Check readiness again.'), { notSubmitted: true });
  try {
    ({ summary, argv, settled, sharedFile, reviewed } = await proposal(root, input, ctx));
    if (summary.digest !== input.digest || summary.expires < Date.now())
      throw Error('The launch plan changed. Choose again.');
  } catch (error) {
    // Only a failed preflight is known not to have reached the launcher.
    // A lost answer or an error after claiming work remains unconfirmed.
    throw Object.assign(heldApproval(root, input, error), { notSubmitted: true });
  }
  let launched;
  let same;
  try {
    if (reviewed) return await startReviewed(root, reviewed.prepared, reviewed.host);
    same = claimStart(root, summary, { settled, held: sharedFile, launch: () => { launched = ctx.execute(argv); } });
  } catch (error) {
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
    rootOf: (req) => binding(req).root,
    async list(req, candidates) {
      const { root, body } = binding(req);
      const attempts = ctx.attempts(root);
      const list = await ctx.load(attempts, candidates);
      list.entries = await admission(root, ctx, list.entries, attempts).narrow(body);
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
      // The picker needs the verified identity as well as the display label. Never expose the private binding.
      const checked = receipt.reviewedStart === true ? {
        workspace: receipt.workspace, feature: receipt.feature, request: receipt.request,
        digest: receipt.digest, reviewedStart: true, executionVerified: receipt.executionVerified,
        ...(receipt.state === 'accepted' && {planLinkPending: receipt.planLinkPending === true}),
      } : {};
      if (receipt.state === 'accepted')
        return { ok: true, unit, request: receipt.request, ...checked, job: {
          label: receipt.job, session: receipt.session, account: receipt.account,
          briefSha256: receipt.verifiedBrief, mark: receipt.mark,
        } };
      if (receipt.state === 'refused')
        return { ok: false, unit, ...checked, refusal: { reason: receipt.reason, code: receipt.code } };
      throw Error('Start pending. Check the receipt before retrying.');
    },
  };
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
        const list = await ctx.load(attempts);
        // The page reads the slots and lanes itself and tells them apart from what holds the item.
        const checks = admission(root, ctx, list.entries, attempts);
        list.entries = await checks.narrow({ workspace: req.workspace.id }, { room: false });
        list.waveLimit = await checks.waveLimit();
        return { ...list, settled: [...attempts.settled], outcomes: attempts.outcomes };
      })().finally(() => {
        reading = null;
      });
      const { entries, sources, disputes, settled, outcomes, waveLimit } = await reading;
      res.json({
        workspace: req.workspace.id,
        waveLimit,
        at: new Date().toISOString(),
        entries,
        complete: sources.readable === true,
        ...(sources.readable !== true && { incomplete: sources.stamps }),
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
  if (ctx.reviewedHosts?.size) app.post(route + '/recover', ctx.guard, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const root = workspace(req, ctx.cfg);
      const { workspace: id, request } = req.body ?? {};
      if (id !== req.workspace.id || typeof request !== 'string' || Object.keys(req.body).length !== 2)
        throw Error('Invalid recovery request');
      return res.json(await recoverDispatch(root, ctx, {workspace:id, request}));
    } catch {
      return res.status(409).json({error:'Cannot confirm the reviewed request on this executor.'});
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
