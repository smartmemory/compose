/**
 * cadence-ui-routes.js — `/api/cadence-ui/*` for the `@cadence/ui` Cadence tab (COMPOSE-CADENCE-TAB-1).
 *
 * Mounts the package's own read-only (req, res) handler (`cadence/ui/server/handler.mjs`, CADENCE-UI-BOARD-1) with the
 * same defaults its standalone `serve.mjs` uses: from the Cadence checkout, or in an installed Compose from its own build
 * (`resolveCadenceServer`). The handler owns the command list (read-only argv lists, `commands()` there); Compose adds none
 * and passes no request input to them. GET/HEAD only (the handler answers 405 otherwise), no static dir.
 * No screens in this build, or remote mode (the handler has no Compose auth gate): the handler is not mounted.
 *
 * Screens but no Cadence on this computer (neither the program nor anything it wrote): `/available` says so and the other
 * reads answer `{configured: false, reason, absent: true}`: not set up is an answer, not a failed request. `absent` says that no Cadence
 * was seen here since the start, so a reader names no gap; without it (remote mode, or one that went away) Cadence is unknown. That is looked up per request, so Cadence's first record opens the tab without a restart.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveCadenceServer } from '../lib/cadence-ui-link.js';
import { opsRootOf } from '../lib/ops-settings.js';
import { nameOpsFolder } from '../lib/ops-setup.js';
import { loopbackAllowedHosts } from './loopback-guard.js';
import { getStartupRoot } from './project-root.js';
import { projectReadiness, readBelt } from './cadence-readiness.js';

const PREFIX = '/api/cadence-ui';
const COMPOSE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const NO_CADENCE = 'Cadence was not found on the computer where Compose runs.';
const NOT_HERE = 'Cadence is only shown on the computer where Compose runs.';
const NO_ENGINE = 'the Cadence program was not found on the computer where Compose runs';

/** A folder from Cadence's settings: `~` is the home folder, a relative path starts at the settings. Null when not set. */
function folderOf(value, root, home) {
  if (typeof value !== 'string' || !value) return null;
  return resolve(root, value === '~' ? home : value.startsWith('~/') ? join(home, value.slice(2)) : value);
}

/** Returns true when mounted, false when skipped. */
// `opsRoot`, `stateDir`, `scriptsDir`, `home` and `run` exist for tests (scratch dirs, a fake runner); the cockpit
// passes none of them and gets Cadence's own settings, then `ops_root` of Compose's, then serve.mjs's defaults.
export async function attachCadenceUiRoutes(app, {
  remote = false,
  env = process.env,
  home = homedir(),
  uiDir,
  source = uiDir === null ? null : resolveCadenceServer({ env, home, ...(uiDir ? { uiDir } : {}) }),
  opsRoot = env.CADENCE_UI_OPS_ROOT,
  projectRoot = getStartupRoot(),
  stateDir,
  scriptsDir = join(home, '.claude', 'scripts'),
  run,
} = {}) {
  if (!source || remote) {
    const reason = remote ? NOT_HERE : NO_CADENCE;
    app.get(`${PREFIX}/available`, (_req, res) => res.json({ available: false, reason }));
    app.use(PREFIX, (_req, res) => res.json({ configured: false, reason, ...(remote ? {} : { absent: true }) }));
    return false;
  }
  const { createHandler, runCommand, cadenceConfig, extraLanesOf } = await import(pathToFileURL(source.handler).href);
  const { cfg = {} } = cadenceConfig ? await cadenceConfig(source.root, env) : {};
  const named = opsRootOf(projectRoot, { env: { ...env, HOME: home } });
  nameOpsFolder(named, home);
  const ops = resolve(opsRoot || folderOf(cfg.ops_root, source.root, home) || named || join(home, 'work', 'SmartMemory', 'ops'));
  const state = resolve(stateDir || folderOf(cfg.state_dir, source.root, home) || join(home, '.cadence'));
  const runner = run ?? (source.engine ? null : (cmd) => (cmd.argv[2] === 'cadence' ? Promise.reject(new Error(NO_ENGINE)) : runCommand(cmd)));
  const options = {
    allowedHosts: loopbackAllowedHosts, // defense in depth: the handler refuses a non-loopback Host even if mounted without the app guard
    opsRoot: ops,
    home,
    ...(extraLanesOf && env !== process.env ? { extraLanes: extraLanesOf(cfg.ui?.extra_lanes, source.root, home).lanes } : {}),
    stateDir: state,
    scriptsDir: resolve(scriptsDir),
    cadenceRoot: source.root,
    composeRoot: env.CADENCE_COMPOSE_ROOT || COMPOSE_ROOT, // the plan reader of this Compose
    ...(runner ? { run: runner } : {}),
  };
  const handler = createHandler(options);
  // Submission cannot reuse the screen's 20-second cache after a hold.
  const forStart = createHandler({ ...options, ttlMs: 0 });
  let everFound = false;
  const found = () => {
    const here = Boolean(source.engine) || [join(state, 'snapshot.json'), join(state, 'decisions.jsonl'), join(ops, 'queues')].some((p) => existsSync(p));
    everFound ||= here;
    return here;
  };
  // COMP-COCKPIT-12: the Fleet route calls the same handler in-process (shared cache, no second HTTP hop).
  if (app.locals) Object.defineProperty(app.locals, 'cadenceUiHandler', { configurable: true, enumerable: true, get: () => (found() ? handler : undefined) });
  if (app.locals) Object.defineProperty(app.locals, 'cadenceStartHandler', {
    configurable: true,
    get: () => found() || everFound ? { handler: forStart, snapshot: join(state, 'snapshot.json') } : undefined,
  });
  app.get(`${PREFIX}/available`, (_req, res) => res.json(found() ? { available: true } : { available: false, reason: NO_CADENCE }));
  // The handler routes on `/api/...`; Express strips the mount path, so put `/api` back.
  app.use(PREFIX, async (req, res) => {
    if (!found()) return res.json({ configured: false, reason: NO_CADENCE, ...(everFound ? {} : { absent: true }) });
    req.url = `/api${req.url === '/' ? '' : req.url}`;
    if (req.method === 'GET' && req.path.split('/').filter(Boolean).join('/') === 'api/belt' && app.locals?.checkReadyUnits) {
      try {
        const { status, headers, body } = await readBelt(handler, req);
        const result = status === 200 ? await projectReadiness(req, body, 'units') : body;
        return res.status(status).set(headers).json(result);
      } catch {
        return res.status(503).json({ error: 'Cadence could not read the queue. Refresh to try again.' });
      }
    }
    return handler(req, res);
  });
  return true;
}
