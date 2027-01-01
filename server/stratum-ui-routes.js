/**
 * stratum-ui-routes.js — `/api/stratum-ui/*` for the `@smartmemory/stratum-ui` Stratum tab
 * (COMPOSE-STRAT-TAB-1, STRAT-COMPONENTS-PUBLISH-1).
 *
 * Mounts the package's own (req, res) handler (`server/handler.mjs`, its `./server` export, built to be
 * mounted under Express; from the Mac sibling checkout, else the installed npm package) with Compose's resolved stratum CLI, the same binary `stratum-client.js`
 * uses for query/gate calls. Gate lists and decisions go through that CLI (`query gates`,
 * `gate <action> --token`). Run detail reads the engine's run files read-only, because
 * `stratum query flow` does not return step state or events. Neither present: only `/available` answers, with no.
 * Skipped in remote mode: the handler has no Compose auth gate and /api is the gate's scope.
 *
 * COMP-SUBAPP-STRAT-AUTHOR-1: the handler gets `engineDist` (the built engine, installed or sibling,
 * `resolveStratumEngineDist`) so the builder's `POST /validate` and `/plan` answer; none found, it stays
 * unset and those keep returning 501. `/specs` (Save / Open) is NOT the package's: it passes through to
 * `stratum-spec-routes.js`, mounted after the workspace middleware.
 */
import { isRunWorkflow, runWorkflow } from './stratum-history.js';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveStratumUiDir } from '../lib/stratum-ui-link.js';
import { loopbackAllowedHosts } from './loopback-guard.js';
import { resolveStratumBin } from '../lib/stratum-engine.js';
import { createWorkspaceMiddleware } from './workspace-middleware.js';
import { getTargetRoot } from './project-root.js';
import { answerByRun, openByRun } from './gate-by-run.js';
import { resolveStratumEngineDist, SPECS_PATH } from './stratum-spec-routes.js';

const PREFIX = '/api/stratum-ui';
const MAX_BODY = 64 * 1024;

/** Returns true when mounted, false when only `/available` answers (with no). */
export async function attachStratumUiRoutes(app, { remote = false, resolveKnownWorkspace, uiDir = resolveStratumUiDir(), env = process.env, engineDist = resolveStratumEngineDist() } = {}) {
  // Said, not left out: an unanswered check reads as "not known yet" and the page would go on checking for ever.
  const away = () => { app.get(`${PREFIX}/available`, (_req, res) => res.json({ available: false })); return false; };
  if (!uiDir || remote) return away();
  let stratumBin;
  try { stratumBin = resolveStratumBin('cli', getTargetRoot()); } catch (error) {
    console.warn(`[stratum-ui] the Stratum page is off until Compose is started again: ${error.message}`);
    return away();
  }
  const { createHandler } = await import(pathToFileURL(join(uiDir, 'server', 'handler.mjs')).href);
  const handler = createHandler({
    allowedHosts: loopbackAllowedHosts, // defense in depth: the handler refuses a non-loopback Host even if mounted without the app guard
    flowsDir: env.STRATUM_STATE_ROOT || join(homedir(), '.stratum', 'ts', 'flows'),
    stratumBin,
    caller: 'Compose', // named in the run's log on a gate decided here; an older package ignores it
    ...(engineDist ? { engineDist } : {}),
  });
  app.get(`${PREFIX}/available`, (_req, res) => res.json({ available: existsSync(stratumBin) }));
  // Compose's list and this page show the same approvals: one record takes the answer of both (gate-by-run.js).
  // The package is mounted before the app's workspace middleware. Attribute private
  // copies to the page making the read, even after another window has switched.
  app.get(`${PREFIX}/gates`, createWorkspaceMiddleware({ resolveKnownWorkspace }), (req, res, next) => {
    const end = res.end.bind(res);
    res.end = (body) => end(res.statusCode === 200 ? JSON.stringify(openByRun(JSON.parse(body), req.workspace.root)) : body);
    next();
  });
  app.post(`${PREFIX}/gates/:runId/:stepId/:action`, async (req, res, next) => {
    // What the package refuses unread (another host, another content type) stays its to refuse.
    if (!loopbackAllowedHosts.includes(req.headers.host ?? '') || !String(req.headers['content-type'] ?? '').startsWith('application/json')) return next();
    let text = '';
    for await (const chunk of req) if ((text += chunk).length > MAX_BODY) break;
    let taken = null;
    try { taken = text.length > MAX_BODY ? null : await answerByRun(req.params.runId, req.params.stepId, req.params.action, JSON.parse(text)); } catch (error) {
      if (!(error instanceof SyntaxError)) {
        console.warn(`[stratum-ui] the answer to ${req.params.runId}/${req.params.stepId} was not taken: ${error.message}`);
        taken = { ok: false, kind: 'error', code: 'not saved', message: 'The answer could not be saved. Nothing was decided. Try again.' };
      }
    }
    if (taken) return res.status(taken.ok ? 200 : taken.kind === 'conflict' ? 409 : 422).json(taken);
    req[Symbol.asyncIterator] = async function* () { yield text; }; // the package reads the body itself
    return next();
  });
  // The handler routes on `/api/...`; Express strips the mount path, so put `/api` back.
  const specsSub = SPECS_PATH.slice(PREFIX.length);
  app.use(PREFIX, (req, res, next) => {
    if (req.url === specsSub || req.url.startsWith(`${specsSub}/`) || req.url.startsWith(`${specsSub}?`)) return next();
    req.url = `/api${req.url === '/' ? '' : req.url}`;
    if (isRunWorkflow(req)) return runWorkflow(handler, req, res, uiDir).catch(next);
    return handler(req, res);
  });
  return true;
}

/** Whether the tab can work: the package (sibling or installed) and a mounted route (hidden otherwise). */
export function stratumUiAvailable(uiDir = resolveStratumUiDir()) {
  return Boolean(uiDir);
}
