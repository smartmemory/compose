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
import path from 'node:path';
import { runBuild as defaultRunBuild, abortBuild as defaultAbortBuild, previewRetry as defaultPreviewRetry } from '../lib/build.js';
import { runNew as defaultRunNew } from '../lib/new.js';
import { runBuildAll as defaultRunBuildAll } from '../lib/build-all.js';
import { planBuildAll } from '../lib/build-all-plan.js';
import { runGsd as defaultRunGsd } from '../lib/gsd.js';
import { checkGsdStart } from '../lib/gsd-start.js';
import { requireSensitiveOrPaired as requireSensitiveToken } from './security.js';
import { getDataDir as defaultGetDataDir, getTargetRoot as defaultGetTargetRoot, trackProjectWork } from './project-root.js';
import { RULES_UNREADABLE } from '../lib/project-rules.js';
import { readBuildHistory, reviewedRetry } from '../lib/build-history.js';
import { buildStateView, stopSentence } from '../lib/build-stop.js';

// A launcher conflict (another build/GSD run already owns the feature) is a
// user-facing 409, not a 500. runBuild surfaces "already active"; runGsd
// refuses a concurrent run ("Refusing to start a concurrent run").
function launcherErrorStatus(err) {
  if (err?.code === RULES_UNREADABLE) return 409;
  const msg = err && err.message ? err.message : '';
  return /already active|already running|concurrent run|refusing to start/i.test(msg) ? 409 : 500;
}

/** How a feature or a bug is started from here. The preview of a retry asks with the same values. */
const startOptions = (mode, cwd) => ({ mode, cwd, ...(mode === 'bug' ? { template: 'bug-fix' } : {}) });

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
  let lastClose = { key: null, at: 0 };
  const closeStoppedBuild = (record) => {
    const attempt = { flowId: record.flowId ?? null, pid: record.pid ?? null, startedAt: record.startedAt ?? null };
    const key = JSON.stringify([getDataDir(), attempt]);
    if (stopsRunning || (lastClose.key === key && Date.now() - lastClose.at < 30_000)) return;
    lastClose = { key, at: Date.now() };
    tracked(async () => abortBuild(getDataDir(), record.featureCode, getTargetRoot(), { visionWriter: deps.visionWriter, attempt }))()
      .then((result) => {
        if (result?.ok !== true) console.warn(`[build] WARNING: the record of the stopped build of ${record.featureCode} is still open: ${result?.reason ?? 'no answer'}`);
      })
      .catch((err) => console.warn(`[build] WARNING: the record of the stopped build of ${record.featureCode} is still open: ${err.message}`));
  };

  app.get('/api/build/state', (_req, res) => {
    try {
      const raw = fs.readFileSync(path.join(getDataDir(), 'active-build.json'), 'utf8');
      const record = JSON.parse(raw);
      if (!record || typeof record.featureCode !== 'string' || !record.featureCode.trim()) {
        return res.status(503).json({ error: 'Invalid current build record.' });
      }
      const state = buildStateView(liveBuildState(record), getDataDir());
      if (state?.status === 'aborted' && record.status !== 'aborted' && record.status !== 'killed') closeStoppedBuild(record);
      return res.json({ state });
    } catch (error) {
      if (error.code === 'ENOENT') return res.json({ state: null });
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
      const builds = readBuildHistory(getDataDir(), { limit: filters.length ? Infinity : limit })
        .filter(row => filters.every(([key, value]) => row?.[key] === value));
      if (completedAt && builds.length > 1) {
        return res.status(409).json({ error: 'Ambiguous attempt. Check the feature and flow ID.' });
      }
      res.json({ builds: builds.slice(0, limit) });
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
    res.json({ featureCode: known.code, title: known.title });
  });

  // What "Build all" would build, in order, and what it leaves out. Read-only. The start is sent exactly the list shown.
  app.get('/api/build/all-check', (_req, res) => {
    try {
      const { order, leftOut } = planBuildAll({ cwd: getTargetRoot() });
      res.json({ order, leftOut });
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
      res.json(await previewRetry(featureCode, { ...startOptions(mode, getTargetRoot()), retryOf }));
    } catch (err) {
      console.warn(`[build] WARNING: no preview for a retry of ${featureCode}: ${err.message}`);
      res.status(503).json({ error: 'What a retry runs again could not be worked out. Nothing was started.' });
    }
  });

  app.post('/api/build/start', requireSensitiveToken, async (req, res) => {
    const body = req.body || {};
    const { featureCode, mode = 'feature', description = '', resume = false } = body;

    let retryOf;
    if (Object.hasOwn(body, 'retryOf')) {
      try {
        retryOf = reviewedRetry(getDataDir(), { featureCode, mode, description, resume, retryOf: body.retryOf });
      } catch {
        return res.status(503).json({ error: 'Build history unavailable. Refresh before retrying.' });
      }
      if (!retryOf) return res.status(409).json({ error: 'Retry no longer matches the latest failed or aborted build. Refresh history.' });
      // What the person was shown. Whatever is sent has to match, so an odd value is refused and never read as "not shown".
      if (body.retryOf.preview !== undefined) retryOf.preview = body.retryOf.preview;
    }

    // featureCode is required for feature/bug/gsd; 'new' takes a free-text
    // intent (no code yet) and 'all' sweeps every PLANNED feature.
    if (!featureCode && mode !== 'all' && mode !== 'new') {
      return res.status(400).json({ error: 'featureCode required' });
    }
    if (!['feature', 'bug', 'new', 'all', 'gsd'].includes(mode)) {
      return res.status(400).json({ error: "mode must be 'feature', 'bug', 'new', 'all', or 'gsd'" });
    }

    // PARITY-2: launch the `new` lifecycle from a description (intent).
    if (mode === 'new') {
      const intent = (description || '').trim();
      if (!intent) {
        return res.status(400).json({ error: 'intent (description) required for mode=new' });
      }
      try {
        const result = await runNew(intent, { cwd: getTargetRoot() });
        return res.json(result ?? { ok: true });
      } catch (err) {
        return res.status(500).json({ error: err.message || String(err) });
      }
    }

    // PARITY-8: build-all sweep.
    if (mode === 'all') {
      const { features } = body;
      if (features !== undefined && !(Array.isArray(features) && features.length > 0 && features.every((code) => typeof code === 'string' && code.trim()))) {
        return res.status(400).json({ error: 'features must be a list of feature codes' });
      }
      try {
        const result = await runBuildAll({ cwd: getTargetRoot(), ...(features ? { features } : {}) });
        return res.json(result ?? { ok: true });
      } catch (err) {
        return res.status(launcherErrorStatus(err)).json({ error: err.message || String(err) });
      }
    }

    // PARITY-8: GSD autonomous run for a single feature.
    if (mode === 'gsd') {
      const known = checkGsdStart(getTargetRoot(), featureCode);
      if (!known.ok) return res.status(known.status).json({ error: known.error });
      try {
        const result = await runGsd(featureCode, { cwd: getTargetRoot() });
        return res.json(result ?? { ok: true });
      } catch (err) {
        return res.status(launcherErrorStatus(err)).json({ error: err.message || String(err) });
      }
    }

    // PARITY-2: resume an interrupted bug-fix flow from active-build.json.
    let resumeFlowId = null;
    if (resume === true) {
      if (mode !== 'bug') {
        return res.status(400).json({ error: 'resume is only supported for mode=bug' });
      }
      let active = null;
      try {
        const activePath = path.join(getDataDir(), 'active-build.json');
        active = JSON.parse(fs.readFileSync(activePath, 'utf8'));
      } catch {
        active = null;
      }
      if (!active || active.featureCode !== featureCode || !active.flowId) {
        return res.status(409).json({ error: 'no resumable build for featureCode' });
      }
      if (active.mode && active.mode !== 'bug') {
        return res.status(409).json({ error: `active build is mode=${active.mode}, not resumable as bug` });
      }
      if (body.expectedFlowId !== undefined && body.expectedFlowId !== active.flowId) {
        return res.status(409).json({ error: 'Active run changed. Review the current fix before resuming.' });
      }
      resumeFlowId = active.flowId;
    }

    try {
      const opts = { ...startOptions(mode, getTargetRoot()), description, ...(resumeFlowId ? { resumeFlowId } : {}) };
      if (retryOf) opts.retryOf = retryOf;
      const result = await runBuild(featureCode, opts);
      res.json(result ?? { ok: true });
    } catch (err) {
      res.status(launcherErrorStatus(err)).json({ error: err.message || String(err), ...(err.preview ? { preview: err.preview } : {}) });
    }
  });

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
        return res.status(409).json({ ...result, ok: false, error: result?.reason || 'Stop unconfirmed', message: stopSentence(result ?? {}) });
      }
      const message = stopSentence(result);
      res.json(message ? { ...result, message } : result);
    } catch (err) {
      res.status(500).json({ error: err.message || String(err) });
    }
  });
}
