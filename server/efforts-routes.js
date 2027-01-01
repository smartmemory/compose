/**
 * efforts-routes.js — COMP-EFFORTS-MODEL-1: GET /api/efforts and GET /api/efforts/cite.
 *
 * What is being worked on, by name (contracts/efforts.schema.json), built by lib/efforts.js from the sources
 * lib/efforts-sources.js reads. Read-only. Loopback only: absent in remote mode, like /api/ribbon, and a non-loopback
 * Host or Origin gets 403. Every file read is cached by the file's mtime and size, so a poll with no source change reads
 * no file again; the seat reading (a usage_watch spawn) is cached for 60 s.
 *
 * Paths, each overridable for a sandbox: ops root COMPOSE_EFFORTS_OPS_ROOT (else the process routes' ops root), target
 * root (the project's root: ledger records and the records store), STRATUM_STATE_ROOT, WAVE_CLAIMS_DIR, the owner queue
 * file (resolveOwnerQueueFile). Settings: .compose/compose.json "efforts" {window_days, beats_max}.
 *
 * COMP-EFFORT-SUMMARIES-1: the response merges the checked model summaries cache (lib/effort-summaries.js) and never
 * waits on a model pass; after the response one background pass covers every changed effort. Settings: "summaries".
 * GET /api/efforts/summaries/status reports passes today, the cap and the last WARNING. Under NODE_ENV=test the model
 * runner must be injected (deps.runSummary); the default one refuses, so no test can spawn a real \`claude\`.
 */
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { hasOpsSetup, neverHad } from '../lib/ops-setup.js';
import { opsRootOf } from '../lib/ops-settings.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { itemStatusOf } from '../lib/item-statuses.js';
import { staleRoadmapRows } from '../lib/roadmap-stale.js';
import { roadmapDifferences } from '../lib/roadmap-differences.js';
import { withShown } from '../lib/shown-status.js';
import { taskAt, requestKey } from '../lib/decision-place.js';
import { buildEfforts } from '../lib/efforts.js';
import { createEffortSummarizer } from '../lib/effort-summaries.js';
import { createSourceFileCache, readEffortsSources, resolveCite } from '../lib/efforts-sources.js';
import { roadmapPathsOf } from '../lib/efforts-links-sources.js';
import { jobRegistryDir } from '../lib/job-life.js';
import { resolveOwnerQueueFile, resolveOwnerQueueScript } from '../lib/owner-gates.js';
import { createSourceCache } from './fleet-routes.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { resolveProcessSources } from './process-routes.js';
import { getStartupRoot, getTargetRoot, loadProjectConfig } from './project-root.js';
import { folderOfProject } from './unit-index-routes.js';
import { readSeats } from './usage-routes.js';
import { summarize } from './summarizer.js';

export const EFFORTS_ROUTE = '/api/efforts';
export const EFFORTS_CITE_ROUTE = '/api/efforts/cite';
export const EFFORTS_SUMMARIES_STATUS_ROUTE = '/api/efforts/summaries/status';
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/;

/** Every path the efforts sources are read from. */
export function effortsPaths(env = process.env, targetRoot = getTargetRoot()) {
  const home = env.HOME || homedir();
  return {
    opsRoot: env.COMPOSE_EFFORTS_OPS_ROOT || dirname(resolveProcessSources(env).queuesDir),
    targetRoot,
    stratumRoot: env.STRATUM_STATE_ROOT || join(home, '.stratum', 'ts', 'flows'),
    claimsDir: env.WAVE_CLAIMS_DIR || join(home, '.claude', 'session-state', 'wave-claims'),
    ownerQueueFile: resolveOwnerQueueFile(env, getStartupRoot()),
    jobsDir: jobRegistryDir(env),
    ...roadmapPathsOf(targetRoot), // COMP-OVERVIEW-1: recordsFile, recordsRoot, featuresDir (read-only)
  };
}

const OPS_SETTINGS = ['COMPOSE_EFFORTS_OPS_ROOT'];
/**
 * The variables that name each source. The ledger and the roadmap records are the project's own files, but whoever
 * names an operations folder that is not there wants to hear about the ledger too.
 */
const PROJECT_SOURCES = ['ledger', 'roadmap'];
const SOURCE_SETTINGS = {
  ledger: OPS_SETTINGS,
  verdicts: OPS_SETTINGS, blocks: OPS_SETTINGS, stamps: [...OPS_SETTINGS, 'COMPOSE_PROCESS_QUEUES_DIR'],
  claims: ['WAVE_CLAIMS_DIR'], waves: [...OPS_SETTINGS, 'WAVE_CLAIMS_DIR'], seats: ['COMPOSE_USAGE_WATCH'],
};
const usageScript = (env) => env.COMPOSE_USAGE_WATCH || join(env.HOME || homedir(), '.claude', 'scripts', 'usage_watch.py');
const OPS_FOLDERS = ['units', 'status', 'queues', 'coordination'];
/** A named operations folder that is one: a file it does not have yet is not there, which is no fault. A wrong name is. */
const isOpsFolder = (root) => Boolean(root) && OPS_FOLDERS.some((name) => existsSync(join(root, name)));
const absentSource = (env) => (name, path) => {
  const settings = SOURCE_SETTINGS[name] ?? [];
  const opsRoot = env.COMPOSE_EFFORTS_OPS_ROOT ? null : opsRootOf(getStartupRoot(), { env });
  if (opsRoot && !isOpsFolder(opsRoot) && settings.includes(OPS_SETTINGS[0])) return false;
  return neverHad(path ?? usageScript(env), isOpsFolder(env.COMPOSE_EFFORTS_OPS_ROOT) ? settings.filter((key) => !OPS_SETTINGS.includes(key)) : settings,
    env, { machine: !PROJECT_SOURCES.includes(name) });
};
const ownerQueueExpected = (env, file) =>
  Boolean(file) && !neverHad(file, ['COMPOSE_OWNER_QUEUE_FILE', 'COMPOSE_RIBBON_OWNER_QUEUE', 'SM_OWNER_QUEUE'], env);

function effortsSettings(warn) {
  try {
    const c = loadProjectConfig()?.efforts;
    return c && typeof c === 'object' ? c : {};
  } catch (e) {
    warn('[efforts] WARNING .compose/compose.json unreadable (' + (e?.message ?? e) + '): using the default window and beat count');
    return {};
  }
}

function summariesSettings(warn) {
  try {
    const c = loadProjectConfig()?.summaries;
    return c && typeof c === 'object' ? c : {};
  } catch (e) {
    warn('[efforts] WARNING .compose/compose.json unreadable (' + (e?.message ?? e) + '): summaries use their defaults');
    return {};
  }
}

/** The model runner: summarize() with JSON output and usage; refuses under NODE_ENV=test (inject deps.runSummary). */
export function defaultSummaryRunner(env, projectRoot) {
  return async (prompt, opts = {}) => {
    if (env.NODE_ENV === 'test') throw new Error('refusing to spawn claude under NODE_ENV=test: inject deps.runSummary');
    return summarize(prompt, { ...opts, projectRoot: projectRoot(), outputFormat: 'json' });
  };
}

// Task-scoped replies check the same projection as Monitor. A question can
// still be open while its step was reassigned, retired or retried.
export async function verifyDecisionTask(body, workspace, env = process.env, warn = console.warn) {
  const task = body?.task;
  if (!workspace?.root || task?.workspace !== workspace.id || task.src !== 'owner-queue' ||
      task.id !== body.id || task.version !== body.version || task.unit !== body.unit) return false;
  const scope = effortsPaths(env, workspace.root);
  if (!folderOfProject(scope.opsRoot, workspace.root)) return false;
  const src = await readEffortsSources({ ...scope, absent: absentSource(env), settings: effortsSettings(warn), warn });
  if (!src.sources.asks.ok || !src.sources.waves.ok) return false;
  const doc = buildEfforts(src);
  const current = doc.waiting.find(r => requestKey(r) === requestKey(task));
  return Boolean(current && current.action?.kind !== 'inspect' && current.effort === task.effort &&
    current.step === task.step && taskAt(doc, task, workspace.id));
}

/** A comparison that failed is said to be unknown, never "they agree". */
function differencesOf(root, warn) {
  try {
    return roadmapDifferences(root);
  } catch (error) {
    warn('[efforts] WARNING the roadmap file and the records could not be compared: ' + error.message);
    return { unavailable: true };
  }
}

/** Returns true when mounted, false when skipped (remote mode). \`deps\` are for tests. */
export function attachEffortsRoutes(app, { remote = false, env = process.env, deps = {} } = {}) {
  if (remote) return false;
  const warn = deps.warn ?? console.warn;
  const now = deps.now ?? Date.now;
  const cache = deps.cache ?? createSourceFileCache();
  const state = {};
  const seats = createSourceCache('efforts seats', deps.loadSeats ?? (() => readSeats({
    python: env.COMPOSE_FLEET_PYTHON || 'python3',
    script: usageScript(env), env,
  })), { ttlMs: 60_000, now, warn, logPrefix: '[efforts]' });
  const paths = () => deps.paths ?? effortsPaths(env, getTargetRoot());
  const loadSeats = async () => {
    const r = await seats.get();
    if (!r?.value) throw new Error(r?.error ?? 'no seat reading');
    return r.value;
  };
  let lastSeats = null;
  const summarizers = new Map();
  const summarizerFor = (targetRoot) => {
    const dataDir = join(targetRoot, '.compose', 'data');
    if (!summarizers.has(dataDir)) {
      summarizers.set(dataDir, createEffortSummarizer({ dataDir, settings: () => deps.summarySettings?.() ?? summariesSettings(warn),
        run: deps.runSummary ?? defaultSummaryRunner(env, () => targetRoot), warn, now }));
    }
    return summarizers.get(dataDir);
  };

  app.get(EFFORTS_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    const since = req.query.since;
    if (since !== undefined && (typeof since !== 'string' || !ISO_RE.test(since) || Number.isNaN(Date.parse(since)))) {
      return res.status(400).json({ error: 'since must be an ISO 8601 date-time' });
    }
    try {
      const scope = paths();
      const src = await readEffortsSources({ ...scope, answerWriter: existsSync(resolveOwnerQueueScript(env).script), ownerQueueExpected: ownerQueueExpected(env, scope.ownerQueueFile), absent: absentSource(env), now: now(), since: since ?? null, settings: effortsSettings(warn), cache, loadSeats, warn, state });
      lastSeats = src.seats;
      const summ = summarizerFor(scope.targetRoot);
      const { doc, plan } = summ.merge(buildEfforts(src), src);
      // Project records are neither live efforts nor candidates for model summaries.
      if (!hasOpsSetup(env, env.HOME || homedir()) && !doc.efforts.some(e => e.kind !== 'ask')) {
        try {
          const { data } = capture(scope.targetRoot, { allowEmpty: true, showAbsent: true });
          const differences = staleRoadmapRows(scope.targetRoot);
          const conflicts = new Set(differences.filter(row => row.reason === 'conflict').map(row => row.code));
          const doubled = [...new Set(data.skipped.filter(row => row.reason === 'duplicate-id' && !conflicts.has(row.id)).map(row => row.id))];
          // The starter roadmap includes example table rows without feature IDs.
          // A listed project without its folder is no damaged record: it has a list and a line of its own.
          const gone = (data.portfolio?.projects ?? []).filter(one => one.absent), away = new Set(gone.map(one => one.id));
          const lost = data.skipped.filter(row => !['unnamed-table-row', 'duplicate-id'].includes(row.reason) && !away.has(row.id));
          const stale = differences.filter(row => !row.reason);
          const rowIssues = differences.filter(row => row.reason && !doubled.includes(row.code));
          for (const { id: code, status, headingStatus } of data.features) {
            if (headingStatus && !doubled.includes(code) && !rowIssues.some(issue => issue.code === code && ['conflict', 'written', 'heading'].includes(issue.reason)))
              rowIssues.push({ code, reason: 'heading', row: headingStatus, record: status });
          }
          // A rejected line of text is not evidence of a damaged feature file.
          const damaged = new Set(data.features.filter(row => row.invalidRecord && row.files?.['feature.json']).map(row => row.id));
          const unread = [...new Set([...lost.filter(row => !row.line).map(row => row.id).filter(Boolean), ...damaged])];
          const tableConflicts = data.features.map(row => row.tableConflict).filter(issue => issue && !conflicts.has(issue.code));
          const missingStatus = [...new Set(lost.filter(row => row.reason === 'no-status-line').map(row => row.id).filter(Boolean))];
          doc.projectWork = {
            ...(doubled.length && { doubled }),
            ...(unread.length && { unread }),
            ...(gone.length && { absent: gone.map(one => one.name) }),
            ...(tableConflicts.length && { tableConflicts }),
            ...(missingStatus.length && { missingStatus }),
            ...(stale.length && { stale }),
            ...(rowIssues.length && { rowIssues }),
            items: withShown(data.features, itemStatusOf(scope.targetRoot, data.project))
              .map(({ id, title, status, shown }) => ({ id, title: title || id, status: damaged.has(id) ? 'UNKNOWN' : shown || status || 'UNKNOWN' })),
            skipped: lost.length + [...damaged].filter(id => !lost.some(row => row.id === id && !row.line)).length,
          };
        } catch (error) {
          // Preserve decisions and other readings. Never expose raw file paths or record contents.
          warn('[efforts] WARNING project features unavailable: ' + error.message);
          const reason = {
            'Roadmap source outside workspace': 'The roadmap source is outside this workspace.',
            'Dependency cycle in roadmap': 'The roadmap contains a dependency cycle.',
            'Pending roadmap change. Run compose roadmap durability recover.': 'A pending roadmap change needs recovery.',
          }[error.message];
          doc.projectWork = { items: [], skipped: 0, unavailable: reason || 'Check the roadmap files, history and folder permissions.' };
        }
      } else {
        // Monitor is about live work here. The disagreement is still the project's, so one line names it.
        const differs = differencesOf(scope.targetRoot, warn);
        if (differs) doc.roadmapDiffers = differs;
      }
      // A13-F10: Overview shows the machine's waves under every project; a search of one project must not offer another's.
      if (hasOpsSetup(env, env.HOME || homedir()) && !folderOfProject(scope.opsRoot, scope.targetRoot)) doc.workElsewhere = true;
      res.json(doc);
      setImmediate(() => {
        try { summ.schedule(plan)?.catch((e) => warn('[efforts] WARNING the summaries pass stopped (' + (e?.message ?? e) + '): source titles show')); }
        catch (e) { warn('[efforts] WARNING the summaries pass could not start (' + (e?.message ?? e) + '): source titles show'); }
      });
      return undefined;
    } catch (e) {
      warn('[efforts] WARNING the efforts model could not be built (' + (e?.message ?? e) + ')');
      return res.status(500).json({ error: 'efforts unavailable: ' + String(e?.message ?? e).slice(0, 200) });
    }
  });

  app.get(EFFORTS_SUMMARIES_STATUS_ROUTE, (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    return res.json(summarizerFor(paths().targetRoot).status());
  });

  app.get(EFFORTS_CITE_ROUTE, (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ error: 'host not allowed' });
    const r = resolveCite(req.query.c, { ...paths(), cache, seats: lastSeats });
    if (r.error) return res.status(r.status).json({ error: r.error });
    return res.json(r);
  });
  app.locals.effortSummarizerFor = summarizerFor; // tests wait on the background pass through idle()
  return true;
}
