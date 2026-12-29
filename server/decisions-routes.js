/**
 * decisions-routes.js — `GET /api/decisions` (COMP-COCKPIT-DECISIONS-1): the Decisions pane in Projects › Review.
 *
 *   ?project=<name|fleet|all>&decider=owner,absent,lane,queue&status=standing|all&q=&cursor=&size=50
 *   GET /api/decisions/queue-entry?id= returns one ask of the owner queue with its answer.
 *   GET /api/decisions/ledger-line?path=&line= returns one complete line from the ledger cited by the feed.
 *
 * Reads the ops ledger and the owner queue directly (no Python, no wiki), parsed by `lib/decisions-ledger.js` and paged by
 * `lib/decisions-feed.js`. Projects come from COMP-COCKPIT-PROJECT-MODEL-1 (`readProjects` laneIndex + store prefixes).
 * Each row's commit comes from a cached `git blame` of the ledger (`<dataDir>/ledger-blame.json`) built in the background:
 * while it is cold, rows say "commit pending". Read-only. Loopback only: absent in remote mode, like `/api/ribbon`. A
 * failing source goes to `sourceErrors` as `was not found` or `could not be read`, the raw reason (a file path) only to the log;
 * the route never answers 500 for one source.
 *
 * The ribbon's `decide` marks read the same ledger reader (`ledgerDecisions`), so both views agree on what a decision is.
 */
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, isAbsolute, sep } from 'node:path';
import { resolveOwnerQueueFile } from '../lib/owner-gates.js';
import { attachDecisionContext } from './decision-context.js';
import { decisionReceipt } from './decision-receipt.js';
import { createSourceCache } from './fleet-routes.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { resolveProcessSources } from './process-routes.js';
import { getDataDir, getStartupRoot, getTargetRoot } from './project-root.js';
import { readComposeConfig, readProjects } from './project-model.js';
import { neverHad } from '../lib/ops-setup.js';
import { DEFAULT_DECISION_WRITERS, decisionWritersOf } from '../lib/ops-settings.js';
import { buildDecisions, createLedgerBlame, parseLedger, queueDecisions } from '../lib/decisions-ledger.js';
import { buildPrefixMap, makeProjectResolver, pageDecisions, parseFilters } from '../lib/decisions-feed.js';

export const DECISIONS_ROUTE = '/api/decisions';
const SOURCE_TTL_MS = 120_000;
const LOG = '[decisions]';

/** The ledger path: env `COMPOSE_DECISIONS_LEDGER`, else `<ops>/coordination/ledger.md`. */
export function ledgerPath(env, opsRoot) {
  return env.COMPOSE_DECISIONS_LEDGER || join(opsRoot, 'coordination', 'ledger.md');
}

async function readJsonl(file) {
  const out = [];
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* a torn last line */ }
  }
  return out;
}

const shared = new Map(); // ledger file and writers -> source cache of parsed entries
/**
 * One parsed-ledger cache per file, shared by `/api/decisions` and `/api/ribbon` (120 s). `get()` answers `{value, error}`
 * with `value` the parsed entries. `writers` are the sessions whose OWNER lines are direct (`decisionWriters`). `rows(entries, blame)` memoises the classified rows per entries object and blame head.
 */
export function ledgerDecisions(file, { writers = DEFAULT_DECISION_WRITERS, now = Date.now, warn = console.warn, info = console.log } = {}) {
  const id = JSON.stringify([file, writers]);
  if (!shared.has(id)) {
    const cache = createSourceCache('decisions ledger', async () => parseLedger(await readFile(file, 'utf8'), { now: now(), writers }), { ttlMs: SOURCE_TTL_MS, now, warn, info, logPrefix: LOG });
    const memo = new WeakMap(); // entries -> {key, rows}
    shared.set(id, {
      get: () => cache.get(),
      rows(entries, blame = null) {
        const key = blame ? `${blame.head}:${blame.nlines}` : '-';
        const hit = memo.get(entries);
        if (hit?.key === key) return hit.rows;
        const rows = buildDecisions(entries, { blame, writers });
        memo.set(entries, { key, rows });
        return rows;
      },
    });
  }
  return shared.get(id);
}

/** The reason a page may show. Each source has already logged the raw error, which names files of this computer. */
const plainFault = (error) => (/ENOENT|no such file/i.test(String(error)) ? 'was not found' : 'could not be read');

/** Feature codes of a store file, `[]` when unreadable (logged). */
async function storeCodes(dir, warn) {
  const file = join(dir, '.compose', 'data', 'vision-state.json');
  try {
    const state = JSON.parse(await readFile(file, 'utf8'));
    return (Array.isArray(state?.items) ? state.items : []).map((i) => i?.lifecycle?.featureCode ?? i?.featureCode).filter((c) => typeof c === 'string' && c);
  } catch (e) {
    warn(`${LOG} store ${file} unreadable, its prefixes do not attribute rows: ${e.message}`);
    return [];
  }
}

/** The project model -> `{projects, laneIndex, prefixMap}` for `makeProjectResolver`. */
export async function readProjectScope(hostRoot, warn = console.warn) {
  const model = readProjects(hostRoot, []);
  const stores = [];
  const extra = [];
  for (const p of model.projects) {
    const dirs = [...(p.hasStore ? [p.root] : []), ...p.modules.filter((m) => m.hasStore && m.realpath && !m.error).map((m) => m.realpath)];
    for (const dir of dirs) {
      stores.push({ project: p.name, codes: await storeCodes(dir, warn) });
      const ext = readComposeConfig(dir).config?.externalPrefixes;
      if (Array.isArray(ext)) for (const prefix of ext) if (typeof prefix === 'string') extra.push({ prefix, project: p.name });
    }
  }
  return {
    configured: model.configured,
    projects: model.projects.map((p) => ({ name: p.name, label: p.label, root: p.root, modules: p.modules.map((m) => m.realpath).filter(Boolean) })),
    laneIndex: model.laneIndex,
    prefixMap: buildPrefixMap(stores, extra),
  };
}

/** Returns true when mounted, false when skipped (remote mode). `deps` are for tests. */
export function attachDecisionsRoutes(app, { remote = false, env = process.env, deps = {} } = {}) {
  if (remote) return false;
  const now = deps.now ?? Date.now;
  attachDecisionContext(app, { storeFor: deps.storeFor, now });
  const warn = deps.warn ?? console.warn;
  const info = deps.info ?? console.log;
  const sources = deps.sources ?? resolveProcessSources(env);
  const opsRoot = deps.opsRoot ?? dirname(sources.queuesDir);
  const ledgerFile = ledgerPath(env, opsRoot);
  const ownerQueueFile = resolveOwnerQueueFile(env, getStartupRoot()) ?? join(opsRoot, 'coordination', 'owner-queue.jsonl');
  const hostRoot = ((root) => () => root)(deps.hostRoot ?? getTargetRoot());
  const cacheOpts = { ttlMs: SOURCE_TTL_MS, now, warn, info, logPrefix: LOG };

  const ledger = deps.ledger ?? ledgerDecisions(ledgerFile, { writers: decisionWritersOf(deps.settingsRoot ?? getStartupRoot(), warn), now, warn, info });
  const queue = createSourceCache('decisions owner queue', deps.loadOwnerQueue ?? (() => readJsonl(ownerQueueFile)), cacheOpts);
  const scope = createSourceCache('decisions projects', deps.loadScope ?? (() => readProjectScope(hostRoot(), warn)), cacheOpts);
  // The blame cache needs the ledger inside the ops git checkout; a ledger elsewhere has no commit links (logged once).
  const rel = relative(opsRoot, ledgerFile);
  const inRepo = rel && !rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`);
  if (!inRepo && !deps.blame) warn(`${LOG} ${ledgerFile} is outside ${opsRoot}: rows have no commit links`);
  const opsDoc = (file) => {
    const r = relative(opsRoot, file);
    return r && !r.startsWith('..') && !isAbsolute(r) ? r.split(sep).join('/') : null;
  };
  const ledgerDoc = opsDoc(ledgerFile);
  const queueDoc = opsDoc(ownerQueueFile);
  const blame = deps.blame ?? (inRepo ? createLedgerBlame({ repo: opsRoot, relPath: rel, cacheFile: join((deps.dataDir ?? getDataDir)(), 'ledger-blame.json'), now, warn, info }) : null);

  app.get(`${DECISIONS_ROUTE}/ledger-line`, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ message: 'Host not allowed.' });
    const { path, line: rawLine } = req.query;
    const line = typeof rawLine === 'string' && /^[1-9]\d*$/.test(rawLine) ? Number(rawLine) : NaN;
    if (!Number.isSafeInteger(line)) return res.status(400).json({ message: 'A positive ledger line number is required.' });
    // The path identifies the citation. Only the feed's configured ledger can be opened.
    if (!ledgerDoc || path !== ledgerDoc) return res.status(404).json({ message: 'The cited ledger is unavailable.' });
    try {
      const body = await readFile(ledgerFile, 'utf8');
      let start = 0;
      for (let n = 1; n < line && start < body.length; n++) {
        const newline = body.indexOf('\n', start);
        start = newline === -1 ? body.length : newline + 1;
      }
      if (start === body.length) return res.status(404).json({ message: 'The ledger does not contain that line.' });
      const end = body.indexOf('\n', start);
      const text = end === -1 ? body.slice(start) : body.slice(start, end).replace(/\r$/, '');
      return res.json({ line, text });
    } catch {
      return res.status(503).json({ message: 'The cited ledger could not be read.' });
    }
  });

  // A14-F6: with the Wiki off, a queue row's source is read here.
  app.get(`${DECISIONS_ROUTE}/queue-entry`, async (req, res) => {
    res.set('cache-control', 'no-store');
    if (!isLoopbackRequest(req)) return res.status(403).json({ message: 'Host not allowed.' });
    if (req.query.version !== undefined) return decisionReceipt(ownerQueueFile, req.query, res);
    const { value, error } = await queue.get();
    const entry = Object.assign({}, ...(value ?? []).filter((e) => e && typeof e.id === 'string' && e.id === req.query.id));
    if (!entry.id) {
      return error ? res.status(503).json({ message: "The owner's queue could not be read." })
        : res.status(404).json({ message: "The owner's queue does not hold this entry any more." });
    }
    return res.json({ asked: String(entry.text ?? ''), answered: String(entry.answer ?? '') });
  });

  // No boot warm: the first request starts the blame build in the background (a cold full build is ~90 s, and a git
  // child started at boot would outlive a test server). Until it finishes, rows say "commit pending".
  app.get(DECISIONS_ROUTE, async (req, res) => {
    res.set('cache-control', 'no-store');
    const filters = parseFilters(req.query);
    if (filters.error) return res.status(400).json({ error: filters.error });
    try {
      // A ledger or an owner queue nobody ever had here is not named: the project is complete without it.
      const noLedger = !deps.ledger && neverHad(ledgerFile, ['COMPOSE_DECISIONS_LEDGER'], env);
      const noQueue = !deps.loadOwnerQueue && neverHad(ownerQueueFile, ['COMPOSE_OWNER_QUEUE_FILE', 'COMPOSE_RIBBON_OWNER_QUEUE', 'SM_OWNER_QUEUE'], env);
      if (!noLedger) blame?.refresh();
      const [l, q, s] = await Promise.all([ledger.get(), queue.get(), scope.get()]);
      const sourceErrors = {};
      if (l.error && !noLedger) sourceErrors.ledger = plainFault(l.error);
      if (q.error && !noQueue) sourceErrors.ownerQueue = plainFault(q.error);
      if (s.error) sourceErrors.projects = plainFault(s.error);
      const b = blame && !noLedger ? blame.snapshot() : null;
      if (b?.error) sourceErrors.blame = plainFault(b.error);
      const warmBlame = b && b.head ? b : null;
      const rows = [...(l.value ? ledger.rows(l.value, warmBlame) : []), ...queueDecisions(q.value ?? [])];
      const sc = s.value ?? { projects: [], laneIndex: {}, prefixMap: new Map() };
      const projectsOf = makeProjectResolver({ laneIndex: sc.laneIndex, prefixMap: sc.prefixMap });
      const page = pageDecisions(rows, filters, projectsOf);
      res.json({
        asOf: new Date(now()).toISOString(),
        filters: { project: filters.project, decider: filters.decider, status: filters.status, q: filters.q },
        total: page.total, nextCursor: page.nextCursor, counts: page.counts,
        rows: page.rows.map(({ ts: _ts, ...r }) => ({ ...r, commitPending: r.source === 'ledger' && !r.commit })),
        projects: sc.projects.map((p) => ({ name: p.name, label: p.label, root: p.root, modules: p.modules })),
        // COMP-WIKI-DOC-PATH-LINKS-1: the ledger and the owner queue as paths inside the ops repo (posix), so the pane can open them as wiki docs; null outside it.
        ledgerDoc, queueDoc,
        blame: b ? { state: b.state, head: b.head, nlines: b.nlines, lastBuild: b.lastBuild } : { state: 'off' },
        sourceErrors,
      });
    } catch (error) {
      warn(`${LOG} failed: ${String(error?.message ?? error)}`);
      res.status(500).json({ error: 'The decisions could not be read.' });
    }
  });
  return true;
}
