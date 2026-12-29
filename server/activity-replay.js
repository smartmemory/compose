// Local observation route. A bounded in-memory snapshot pins paging to one
// reading. The original journals remain the only durable stores.
import { join } from 'node:path';
import { pageWindow } from '../lib/activity-replay.js';
import { fileVersion } from '../lib/roadmap-reader/file-version.js';
import { run, captureCut, readerCuts } from './roadmap-cuts.js';
import { isLoopbackRequest } from './loopback-guard.js';
import { refusedQuery } from './known-query.js';

const names = ['from', 'until', 'limit', 'revision', 'next'];
const expiration = 5 * 60_000;
const maximum = 6;
const instant = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function date(value) {
  const day = typeof value === 'string' && instant.exec(value)?.[1];
  if (!day || !Number.isFinite(Date.parse(value)) || new Date(day).toISOString().slice(0, 10) !== day) return null;
  return new Date(value).toISOString();
}

function parse({ from, until, revision, limit = '500', next = '0' }) {
  from = date(from);
  until = date(until);
  if (!from || !until || from >= until || !/^[1-9]\d{0,2}$/.test(limit) || +limit > 500 ||
      !/^(0|[1-9]\d*)$/.test(next) || !Number.isSafeInteger(+next) || (!revision && +next) ||
      (revision !== undefined && !revision)) return null;
  return { from, until, revision, limit: +limit, offset: +next };
}

function scopeOf(root) {
  const directory = fileVersion(root)?.split(':').slice(0, 2);
  return JSON.stringify([directory, fileVersion(join(root, '.compose', 'compose.json')),
    fileVersion(join(root, '.compose', 'data', 'work-control', 'policy.json'))]);
}

// The current-activity and Replay readers corroborate the same relationships.
export function activityScope({ workspace, project, portfolio, cut, revision, execution, enrollment, features }) {
  return {
    workspace, project, portfolio: !!portfolio, cut, revision, execution, enrollment,
    features: features.map(({ id, project, aliases, ambiguous, invalidRecord }) =>
      ({ aliases, id, project, ambiguous, invalidRecord })),
  };
}

// Reuse Monitor's latest catalog only if the workspace and every source stamp
// still match. Never reuse its observations or evict the user's roadmap cut.
async function observe(app, root, workspace, from, until) {
  const candidate = [...readerCuts(app).values()].reverse().find(entry => entry.id === workspace && entry.root === root);
  const known = candidate && await captureCut(app, root, workspace, { map: true, cut: candidate.snapshot.data.cut });
  const catalog = known ? activityScope(known.snapshot.data) : null;
  return run({ root, replay: { workspace, from, until, catalog } });
}

export function attachActivityReplay(app) {
  const snapshots = new Map(), loading = new Map();
  app.get('/api/builds/activity/replay', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (refusedQuery(req, res, names, 'Activity Replay')) return;
    const args = Object.values(req.query).every(v => typeof v === 'string') && parse(req.query);
    if (!args) return res.status(400).json({ error: 'Choose a valid time interval and activity page.' });
    const { id, root } = req.workspace ?? {};
    const { from, until, revision, limit, offset } = args;
    const refuse = (status, code = 409) => res.status(code).json({ version: 1, workspace: req.get('X-Compose-Workspace-Id') || 'unavailable',
      status, coverage: 'unknown', unverified: 0, from, until, revision: 'none', readAt: new Date().toISOString(), events: [], next: null });
    if (!isLoopbackRequest(req) || !root || !id || res.get('X-Compose-Workspace-Fallback') ||
        req.get('X-Compose-Workspace-Id') !== id) return refuse('denied');
    try {
      const scope = scopeOf(root);
      const key = JSON.stringify([id, root, from, until, scope]);
      for (const [id, snapshot] of snapshots) {
        if (Date.now() - Date.parse(snapshot.data.readAt) > expiration) snapshots.delete(id);
      }
      if (revision) {
        const saved = snapshots.get(revision);
        if (saved?.key !== key || offset > saved.data.events.length) return refuse('expired');
        return res.json(pageWindow(saved.data, offset, limit));
      }
      if (!loading.has(key)) {
        if (loading.size >= maximum) return refuse('unavailable', 503);
        loading.set(key, observe(app, root, id, from, until).finally(() => loading.delete(key)));
      }
      const data = await loading.get(key);
      if (data.status === 'denied' || scopeOf(root) !== scope) return refuse('denied');
      if (data.status === 'unavailable') return refuse('unavailable', 503);
      snapshots.set(data.revision, { key, data });
      if (snapshots.size > maximum) snapshots.delete(snapshots.keys().next().value);
      return res.json(pageWindow(data, offset, limit));
    } catch (error) {
      return ['EACCES', 'EPERM'].includes(error.code) ? refuse('denied') : refuse('unavailable', 503);
    }
  });
}
