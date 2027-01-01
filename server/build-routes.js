/**
 * build-routes.js — POST /api/build/start, POST /api/build/abort.
 *
 * Both endpoints require the sensitive token. They wrap the importable
 * `runBuild` / `abortBuild` functions from `lib/build.js` (used by the CLI).
 *
 * Concurrency: `runBuild` rejects a second build for the same featureCode
 * while one is active. Different featureCodes can run concurrently.
 * `active-build.json` is last-writer-wins; "the most recent active build"
 * is what the mobile UI surfaces.
 *
 * `attachBuildRoutes(app, deps?)` — `deps` is optional and primarily for
 * tests; it lets a caller inject mock `runBuild` / `abortBuild` / `getDataDir`.
 */

import { liveBuildState } from './workspace-activity.js';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { buildApprovals } from '../lib/build-approvals.js';
import { runBuild as defaultRunBuild, abortBuild as defaultAbortBuild, interruptedBuilds, previewRetry as defaultPreviewRetry } from '../lib/build.js';
import { runNew as defaultRunNew } from '../lib/new.js';
import { runBuildAll as defaultRunBuildAll } from '../lib/build-all.js';
import { validRevision, validRevisions } from '../lib/build-all-source.js';
import { checkBuildStart, planBuildAll } from '../lib/build-all-plan.js';
import { noRoadmapYet, NO_ROADMAP_YET } from '../lib/roadmap-start.js';
import { runGsd as defaultRunGsd } from '../lib/gsd.js';
import { checkGsdStart } from '../lib/gsd-start.js';
import { requireSensitiveOrPaired as requireSensitiveToken } from './security.js';
import { getDataDir as defaultGetDataDir, getTargetRoot as defaultGetTargetRoot, trackProjectWork } from './project-root.js';
import { RULES_UNREADABLE } from '../lib/project-rules.js';
import { readBuildRecords, reviewedRetry } from '../lib/build-history.js';
import { hideInFailures, maskAll, maskSecrets } from '../lib/mask-secrets.js';
import { STANDARD, goOnSame, retrySame, startSame, withWorkflow, workflowOptions } from '../lib/build-again.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { StartConflict, firstAttempt, recordBuildStart, requestStatus } from '../lib/build-start-receipts.js';
import { REQUEST_ID } from '../lib/roadmap-launch-receipts.js';
import { otherRecords, recordFiles, recordOfFeature, shownBeside } from '../lib/build-record.js';
import { buildStateView, driverState, stopSentence } from '../lib/build-stop.js';
import { lookupBuildCancel } from '../lib/build-cancel.js';
import { withBuildFacts } from '../lib/build-facts.js';

// A launcher conflict (another build/GSD run already owns the feature) is a
// user-facing 409, not a 500. runBuild surfaces "already active"; runGsd
// refuses a concurrent run ("Refusing to start a concurrent run").
function launcherErrorStatus(err) {
  if (err?.code === RULES_UNREADABLE || ['BUILD_ALREADY_CLAIMED', 'BUILD_WORK_WAITING', 'BUILD_DEVIN_REFUSED'].includes(err?.code)) return 409;
  const msg = err && err.message ? err.message : '';
  return /already active|already running|concurrent run|refusing to start/i.test(msg) ? 409 : 500;
}

/** How a feature or a bug is started from here. The preview of a retry asks with the same values. `same` = as an earlier build. */
const startOptions = (mode, cwd, same) => ({ mode, cwd, ...(same?.options ?? workflowOptions(mode)) });

const MODES = ['feature', 'bug', 'new', 'all', 'gsd'];
const isCodeList = (list) => Array.isArray(list) && list.length > 0 && list.every((code) => typeof code === 'string' && code.trim());

/** What is wrong with the start that was sent, in words, or null. Such a start is not one: it is not recorded. */
function malformed({ request, featureCode, mode, description, resume, features, revisions, sourceRevision, again, retryOf, expectedFlowId }) {
  if (request !== undefined && !(typeof request === 'string' && REQUEST_ID.test(request))) return 'The request of the start is not valid.';
  // 'new' takes a text (there is no code yet) and 'all' the open features of the roadmap.
  if (!featureCode && mode !== 'all' && mode !== 'new') return 'featureCode required';
  if (!MODES.includes(mode)) return "mode must be 'feature', 'bug', 'new', 'all', or 'gsd'";
  if (mode === 'new' && !(typeof description === 'string' && description.trim())) return 'intent (description) required for mode=new';
  if (mode === 'all' && features !== undefined && !isCodeList(features)) return 'features must be a list of feature codes';
  if (revisions !== undefined && (mode !== 'all' || !validRevisions(features, revisions))) return 'Invalid build confirmation. Review Build all again.';
  if (sourceRevision !== undefined && (!validRevision(sourceRevision) || !['feature', 'bug', 'gsd'].includes(mode) ||
      resume || again !== undefined || retryOf !== undefined || expectedFlowId !== undefined || features !== undefined)) {
    return 'Invalid build confirmation. Review this start again.';
  }
  if (resume === true && mode !== 'bug') return 'resume is only supported for mode=bug';
  if (expectedFlowId !== undefined && (!['feature', 'bug'].includes(mode) || typeof expectedFlowId !== 'string' ||
      !expectedFlowId.trim() || again !== undefined || retryOf !== undefined)) return 'A continuation must name only the current run.';
  if (again !== undefined && (!['feature', 'bug'].includes(mode) || description || resume || retryOf)) return 'again goes with a feature or a bug and nothing else';
  return null;
}

const workspaceOf = (req, root) => req.workspace?.id ?? deriveId({ root }).id;
const brief = (text) => maskSecrets(String(text)).slice(0, 500);
/** An answer as it leaves the server: what looks like a key in its failure texts is hidden. */
const shown = (answer) => JSON.parse(JSON.stringify(answer, hideInFailures));

/** Nothing was started. The reason stays on the receipt. */
const refused = (status, reason, more = {}) => ({ status, body: { error: reason, ...more }, end: { state: 'refused', reason: brief(reason) } });

const STOPPED_FIX = 'This fix was stopped, so it cannot go on where it was. To do it again, start it as a new fix.';
const ENDED_FIX = { aborted: STOPPED_FIX, killed: STOPPED_FIX, cancelled: STOPPED_FIX,
  complete: 'This fix is complete, so there is nothing to go on with. To do it again, start it as a new fix.' };

/** The interrupted bug fix that a resume goes on with, or why there is none. */
function resumableFix(dataDir, featureCode, expectedFlowId) {
  const active = recordOfFeature(dataDir, featureCode);
  if (!active?.flowId) return { error: 'no resumable build for featureCode' };
  if (active.mode && active.mode !== 'bug') return { error: `active build is mode=${active.mode}, not resumable as bug` };
  if (expectedFlowId !== undefined && expectedFlowId !== active.flowId) return { error: 'Active run changed. Review the current fix before resuming.' };
  if (ENDED_FIX[active.status]) return { error: ENDED_FIX[active.status] };
  return { flowId: active.flowId };
}

/** The first attempt, for a start that was refused because of it. A start from the command line has a claim but no receipt. */
function inTheWay(root, err, featureCode) {
  if (err?.code !== 'BUILD_ALREADY_CLAIMED' || !err.holder) return {};
  const { request, kind, startedAt } = err.holder;
  let first = null;
  try { first = firstAttempt(root, request); } catch (error) {
    console.warn(`[build] WARNING: the receipt of the running start could not be read: ${error.message}`);
  }
  return { first: first ?? { kind: 'build', request: request ?? null, code: featureCode ?? null, mode: kind, state: 'running', at: startedAt } };
}

/** How a run ended, as its own result says it. A result that does not say is `outcome: null`, unknown. */
export function buildEnd(mode, result) {
  const end = { state: 'ended', outcome: null };
  if (mode === 'all' && Array.isArray(result?.built)) {
    const { built, failed = [], skipped = [], busy = [] } = result;
    // The short explanation is for older clients. Keep each reason on the same receipt for recovery after a lost reply.
    const skippedReasons = Object.fromEntries(skipped.map(code => [code,
      Object.hasOwn(result.skippedReasons ?? {}, code) && result.skippedReasons[code]
        ? maskSecrets(String(result.skippedReasons[code])) : 'No reason was recorded.']));
    const reasons = skipped.map(code => `${code} (${skippedReasons[code]})`);
    return { ...end, outcome: failed.length ? 'failed' : skipped.length ? 'partial' : 'complete', built, failed, skipped, busy,
      ...(result.fileHolds && { fileHolds: maskAll(result.fileHolds) }),
      ...(reasons.length > 0 && { reason: brief('Skipped ' + reasons.join(', ')), skippedReasons }) };
  }
  const status = typeof result?.status === 'string' ? result.status : null;
  if (result?.completionHeld === true) end.outcome = 'review';
  else if (result?.ok === true || status === 'completed') end.outcome = 'complete';
  else end.outcome = status ?? (result?.ok === false ? 'failed' : null);
  const flowId = result?.flowId ?? result?.runId ?? result?.flow_id;
  if (typeof flowId === 'string') end.flowId = flowId;
  const reason = result?.failureReason ?? result?.reason;
  if (typeof reason === 'string' && reason) end.reason = brief(reason);
  return end;
}

export function attachBuildRoutes(app, deps = {}) {
  const tracked = run => (...args) => trackProjectWork(() => run(...args));
  const runBuild = tracked(deps.runBuild || defaultRunBuild);
  const abortBuild = deps.abortBuild || defaultAbortBuild;
  const previewRetry = tracked(deps.previewRetry || defaultPreviewRetry);
  const runNew = tracked(deps.runNew || defaultRunNew);
  const runBuildAll = tracked(deps.runBuildAll || defaultRunBuildAll);
  const runGsd = tracked(deps.runGsd || defaultRunGsd);
  const getDataDir = deps.getDataDir || defaultGetDataDir;
  // Bind build dispatch to the active project root (the same global target the
  // vision store + getDataDir() use). Without this the runners default to
  // process.cwd(), which switchProject() does not chdir — so after a project
  // switch the cockpit and a launched build could target different workspaces.
  const getTargetRoot = deps.getTargetRoot || defaultGetTargetRoot;

  // A stop that was asked for ends when the program does, also when that is after the answer. The record on disk is then closed
  // the same way "Stop again" closes it, so that disk and screen say the same. Not while a stop is still being answered.
  let stopsRunning = 0;
  const lastClose = new Map(); // of each run: when its record was last closed
  const looksAgain = new Map(); // of each run whose agents were not seen to end: how often the engine was asked
  const closing = new Set();
  const closeStoppedBuild = (record, { agentsLeft = false } = {}) => {
    const attempt = { flowId: record.flowId ?? null, pid: record.pid ?? null, startedAt: record.startedAt ?? null };
    const key = JSON.stringify([getDataDir(), attempt]);
    const asked = looksAgain.get(key) ?? 0;
    const pause = agentsLeft ? Math.min(3000 * 2 ** asked, 60_000) : 30_000;
    if (stopsRunning || closing.has(key) || Date.now() - (lastClose.get(key) ?? 0) < pause) return;
    lastClose.set(key, Date.now());
    if (agentsLeft) looksAgain.set(key, asked + 1);
    closing.add(key);
    tracked(async () => abortBuild(getDataDir(), record.featureCode, getTargetRoot(), { visionWriter: deps.visionWriter, attempt }))()
      .then((result) => {
        if (result?.ok !== true) console.warn(`[build] WARNING: the record of the stopped build of ${record.featureCode} is still open: ${result?.reason ?? 'no answer'}`);
      })
      .catch((err) => console.warn(`[build] WARNING: the record of the stopped build of ${record.featureCode} is still open: ${err.message}`))
      .finally(() => closing.delete(key));
  };

  const programGone = (record) => (record.pid === process.pid ? !lookupBuildCancel(record.flowId) : driverState(record) === 'gone');

  /** The record as a person should see it. A stopped build whose program ended meanwhile is closed on disk too. */
  const viewOf = (record) => {
    const view = buildStateView(record, getDataDir());
    if (view?.status === 'aborted' && record.status !== 'aborted' && record.status !== 'killed') closeStoppedBuild(record);
    // Stopped, but the end of its agents was not seen (Ctrl-C ends a program before the engine answers). With the program gone the
    // engine is asked again, as "Stop again" does. Only its answer turns "stopping" into "aborted".
    if (view?.agentsLeft && programGone(record)) closeStoppedBuild(record, { agentsLeft: true });
    return view;
  };

  // `state` is the build that started last, `others` are the ones beside it that have not ended, the interrupted ones included.
  app.get('/api/build/state', (_req, res) => {
    const others = () => otherRecords(getDataDir()).map(viewOf).filter(shownBeside).map(withBuildFacts);
    try {
      const raw = fs.readFileSync(recordFiles(getDataDir())[0], 'utf8');
      const record = JSON.parse(raw);
      if (!record || typeof record.featureCode !== 'string' || !record.featureCode.trim()) {
        return res.status(503).json({ error: 'Invalid current build record.' });
      }
      // An ended build becomes history after a while. One that only says so ("stopping") never does.
      const view = viewOf(record);
      const state = view === record ? liveBuildState(record) : view;
      return res.json({ state: withBuildFacts(state), others: others() });
    } catch (error) {
      if (error.code === 'ENOENT') return res.json({ state: null, others: others() });
      return res.status(503).json({ error: 'Cannot read the current build record.' });
    }
  });

  // COMP-COCKPIT-3: read-only past-builds history. No sensitive token —
  // mirrors GET /api/build/state (read-only, no secrets in the records).
  app.get('/api/builds', (req, res) => {
    try {
      const raw = parseInt(req.query.limit, 10);
      const limit = Number.isFinite(raw) ? Math.min(Math.max(raw, 1), 200) : 50;
      const { featureCode, flowId, completedAt } = req.query;
      const filters = Object.entries({ featureCode, flowId, completedAt }).filter(([, value]) => value !== undefined);
      if (filters.some(([, value]) => typeof value !== 'string' || !value.trim()) ||
          (completedAt && !Number.isFinite(Date.parse(completedAt)))) {
        return res.status(400).json({ error: 'Invalid build history selection.' });
      }
      // Match before limiting. An older predecessor can fall outside the newest page.
      const read = readBuildRecords(getDataDir(), { limit: filters.length ? Infinity : limit });
      const builds = read.builds.filter(row => filters.every(([key, value]) => row?.[key] === value));
      if (!filters.length) builds.unshift(...interruptedBuilds(getDataDir())); // their programs were killed: no past builds yet, but no build is missing here
      if (completedAt && builds.length > 1) {
        return res.status(409).json({ error: 'Ambiguous attempt. Check the feature and flow ID.' });
      }
      res.json({ builds: builds.slice(0, limit).map((row) => withWorkflow(row, getTargetRoot())), ...(read.damaged && { damaged: read.damaged }) });
    } catch (err) {
      res.status(500).json({ error: err.message || String(err) });
    }
  });

  // What "Run GSD" would start, asked by the page before its question. Read-only; the start makes the same check again.
  app.get('/api/build/gsd-check', (req, res) => {
    const { featureCode } = req.query;
    if (typeof featureCode !== 'string' || !featureCode.trim()) return res.status(400).json({ error: 'featureCode required' });
    const known = checkGsdStart(getTargetRoot(), featureCode);
    if (!known.ok) return res.status(known.status).json({ error: known.error });
    const may = mayStart({ featureCode, mode: 'gsd', evidence: req.query.evidence === '1' }, getTargetRoot());
    if (!may.ok) return res.status(may.status).json({ error: may.error });
    res.json({ featureCode: known.code, title: known.title, sourceRevision: may.sourceRevision, prerequisites: may.prerequisites });
  });

  /** The holds of one start, the same for every page that asks and for the start itself. */
  const mayStart = ({ featureCode, mode, again, evidence, sourceRevision }, root) => checkBuildStart({
    cwd: root, code: featureCode, mode, evidence, sourceRevision, again: again || mode === 'gsd', resolveWorkspace: app.locals?.resolveWorkspace });

  // What a start of one feature or bug fix would build, asked by the page before its question. Read-only. The start asks again.
  app.get('/api/build/feature-check', (req, res) => {
    const { featureCode, mode = 'feature' } = req.query;
    if (typeof featureCode !== 'string' || !featureCode.trim()) return res.status(400).json({ error: 'featureCode required' });
    if (!['feature', 'bug'].includes(mode)) return res.status(400).json({ error: "mode must be 'feature' or 'bug'" });
    const may = mayStart({ featureCode, mode, evidence: req.query.evidence === '1' }, getTargetRoot());
    res.json(may.ok ? { state: 'ready', title: may.title, plan: may.plan, planExcerpt: may.planExcerpt, planWarning: may.planWarning,
      sourceRevision: may.sourceRevision, prerequisites: may.prerequisites } : { state: 'held', why: may.error, hold: may.hold, waitsFor: may.waitsFor });
  });

  // What "Build all" would build, in order, and what it leaves out. Read-only. The start is sent exactly the list shown.
  app.get('/api/build/all-check', (_req, res) => {
    try {
      if (noRoadmapYet(getTargetRoot())) return res.status(404).json({ error: NO_ROADMAP_YET });
      const { order, leftOut, policy, dag } = planBuildAll({ cwd: getTargetRoot(), resolveWorkspace: app.locals?.resolveWorkspace });
      const byCode = new Map(dag.map(node => [node.code, node.deps]));
      const steps = order.map(row => ({ ...row, prerequisites: byCode.get(row.code) ?? [] }));
      res.json({ order: steps, leftOut, policy, approvals: buildApprovals(getTargetRoot()) });
    } catch (err) {
      console.warn('[build] the list for "Build all" could not be read:', err.message);
      res.status(503).json({ error: 'The roadmap could not be read, so nothing was started.' });
    }
  });

  // What "Retry" would run again, asked by the page before its question. Read-only. The start works it out again and refuses when
  // the answer is not the one the page sends back. Contract: contracts/build-retry-preview.schema.json
  app.get('/api/build/retry-preview', async (req, res) => {
    const { featureCode, mode, completedAt, flowId } = req.query;
    let retryOf;
    try {
      retryOf = reviewedRetry(getDataDir(), { featureCode, mode, retryOf: { completedAt, flowId: flowId ?? null } });
    } catch {
      return res.status(503).json({ error: 'Build history unavailable. Refresh before retrying.' });
    }
    if (!retryOf) return res.status(409).json({ error: 'Retry no longer matches the latest failed or aborted build. Refresh history.' });
    try {
      const same = retrySame(getDataDir(), getTargetRoot(), { featureCode, retryOf });
      if (same.error) return res.json({ state: 'blocked', why: same.error });
      const may = mayStart({ featureCode, mode, again: true }, getTargetRoot());
      if (!may.ok) return res.json({ state: 'blocked', why: may.error });
      res.json(await previewRetry(featureCode, { ...startOptions(mode, getTargetRoot(), same), retryOf }));
    } catch (err) {
      console.warn(`[build] WARNING: no preview for a retry of ${featureCode}: ${err.message}`);
      res.status(503).json({ error: 'What a retry runs again could not be worked out. Nothing was started.' });
    }
  });

  // What became of a start, asked by its request. Read-only. Contract: contracts/build-start-receipt.schema.json
  app.get('/api/build/start-status', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const root = fs.realpathSync(getTargetRoot());
      res.json(requestStatus(root, workspaceOf(req, root), req.query.request));
    } catch (err) {
      if (err.message === 'Invalid launch request ID') return res.status(400).json({ error: 'The request of the start is missing or not valid.' });
      console.warn(`[build] WARNING: the receipt of a start could not be read: ${err.message}`);
      res.status(503).json({ error: 'The receipt of this start could not be read. What became of it is not known.' });
    }
  });

  app.post('/api/build/start', requireSensitiveToken, async (req, res) => {
    const asked = { mode: 'feature', description: '', resume: false, ...req.body };
    const wrong = malformed(asked);
    if (wrong) return res.status(400).json({ error: wrong });

    // One start has one request, a sent one included. It is on disk before anything runs, so that asking for it after a lost
    // answer finds it, and sending it again starts nothing.
    const request = asked.request ?? randomUUID();
    const root = getTargetRoot();
    let receipt;
    try {
      receipt = recordBuildStart(root, workspaceOf(req, root), request, asked);
    } catch (err) {
      if (err instanceof StartConflict) return res.status(409).json({ error: err.message, request, ...(err.first && { first: err.first }) });
      console.warn(`[build] WARNING: a start could not be recorded: ${err.message}`);
      return res.status(503).json({ error: 'The start could not be recorded, so nothing was started.', request });
    }
    if (receipt.known) return res.json({ ...receipt.known, repeated: true });

    const { status, body, end } = receipt.first
      ? refused(409, 'This project is already being made from the same words. Nothing new was started.', { first: receipt.first })
      : await start({ ...asked, request }, root);
    const startResult = shown(end);
    receipt.end(startResult);
    const showResult = asked.mode === 'gsd' || (asked.mode === 'all' && (Array.isArray(startResult.built) || startResult.skipped?.length || startResult.fileHolds));
    res.status(status).json({ ...shown(body), request, ...(showResult && { startResult }) });
  });

  /** Make one recorded start. Answers when the run has ended: what the caller gets, and how the receipt ends. */
  async function start({ request, featureCode, mode, description, resume, features, ...asked }, root) {
    let retryOf;
    if (Object.hasOwn(asked, 'retryOf')) {
      try {
        retryOf = reviewedRetry(getDataDir(), { featureCode, mode, description, resume, retryOf: asked.retryOf });
      } catch {
        return refused(503, 'Build history unavailable. Refresh before retrying.');
      }
      if (!retryOf) return refused(409, 'Retry no longer matches the latest failed or aborted build. Refresh history.');
      // What the person was shown. Whatever is sent has to match, so an odd value is refused and never read as "not shown".
      if (asked.retryOf.preview !== undefined) retryOf.preview = asked.retryOf.preview;
    }
    if (mode === 'gsd') {
      const known = checkGsdStart(root, featureCode);
      if (!known.ok) return refused(known.status, known.error);
    }
    // A run that goes on was let in when it began. Everything else is asked now.
    if (['feature', 'bug', 'gsd'].includes(mode) && resume !== true && asked.expectedFlowId === undefined) {
      const may = mayStart({ featureCode, mode, sourceRevision: asked.sourceRevision, again: Boolean(retryOf) || asked.again !== undefined }, root);
      if (!may.ok) return refused(may.status, may.error);
    }
    let resumeFlowId = null;
    if (resume === true) {
      const found = resumableFix(getDataDir(), featureCode, asked.expectedFlowId);
      if (found.error) return refused(409, found.error);
      resumeFlowId = found.flowId;
    }

    // An earlier build that starts again or goes on runs its own workflow, or nothing runs.
    let same = null;
    if (['feature', 'bug'].includes(mode)) {
      try {
        if (retryOf) same = retrySame(getDataDir(), root, { featureCode, retryOf });
        else if (asked.again !== undefined) same = startSame(getDataDir(), root, { featureCode, mode, again: asked.again });
        else if (asked.expectedFlowId !== undefined && !resumeFlowId) same = goOnSame(getDataDir(), root, { featureCode, mode, expectedFlowId: asked.expectedFlowId });
      } catch (err) {
        console.warn(`[build] WARNING: the earlier build could not be read: ${err.message}`);
        return refused(503, 'The list of past builds could not be read. Nothing was started. Try again in a moment.');
      }
      if (same?.error) return refused(409, same.error);
    }
    const ran = ['feature', 'bug'].includes(mode) ? { workflow: same?.workflow ?? STANDARD[mode] } : {};

    const opts = { cwd: root, startRequest: request };
    const run = {
      new: () => runNew(description.trim(), opts),
      all: () => runBuildAll({ ...opts, resolveWorkspace: app.locals?.resolveWorkspace, ...(features ? { features, revisions: asked.revisions } : {}) }),
      gsd: () => runGsd(featureCode, opts),
    }[mode] ?? (() => runBuild(featureCode, { description, ...startOptions(mode, root, same), startRequest: request,
      ...(resumeFlowId ? { resumeFlowId } : {}), ...(retryOf ? { retryOf } : {}) }));
    try {
      const result = await run();
      return { status: 200, body: result ?? { ok: true }, end: { ...buildEnd(mode, result), ...ran } };
    } catch (err) {
      if (err.buildStopped) return { status: 200, body: { ok: false, status: 'aborted' }, end: { state: 'ended', outcome: 'aborted', ...ran } };
      const reason = err.message || String(err);
      if (resumeFlowId && err.code === 'FLOW_CANCELLED') {
        console.warn(`[build] a stopped fix was asked to go on: ${reason}`);
        return refused(409, STOPPED_FIX);
      }
      const status = mode === 'new' && !['EARLIER_AGENTS_LEFT', 'BUILD_ALREADY_CLAIMED'].includes(err.code) ? 500 : launcherErrorStatus(err);
      if (status === 409) return refused(409, reason, { ...(err.preview && { preview: err.preview }), ...inTheWay(root, err, featureCode) });
      return { status, body: { error: reason, ...(err.preview && { preview: err.preview }) },
        end: { state: 'ended', outcome: 'failed', reason: brief(reason), ...ran } };
    }
  }

  app.post('/api/build/abort', requireSensitiveToken, async (req, res) => {
    const body = req.body || {};
    const { featureCode } = body;
    if (!featureCode) {
      return res.status(400).json({ error: 'featureCode required' });
    }
    try {
      // C2: thread the ACTIVE PROJECT ROOT so abortBuild resolves the stratum
      // engine from the project's capabilities (the route may have switched
      // projects at runtime; process.cwd() is not the project root).
      const options = { visionWriter: deps.visionWriter };
      // Only legacy non-browser integration clients may omit an attempt.
      if (Object.hasOwn(body, 'attempt') || req.device || req.get('origin') || !req.get('x-compose-token')) {
        options.attempt = body.attempt;
      }
      stopsRunning += 1;
      let result;
      try { result = await tracked(abortBuild)(getDataDir(), featureCode, getTargetRoot(), options); }
      finally { stopsRunning -= 1; }
      if (result?.ok !== true && !(result?.ok === undefined && result?.aborted === true)) {
        return res.status(409).json(shown({ ...result, ok: false, error: result?.reason || 'Stop unconfirmed', message: stopSentence(result ?? {}) }));
      }
      res.json(shown(result));
    } catch (err) {
      res.status(500).json(shown({ error: err.message || String(err) }));
    }
  });
}
