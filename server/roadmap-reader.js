import { heldInitiative } from './initiative-paths-routes.js';
import { withOwnership } from '../lib/roadmap-reader/membership.js';
// Local, workspace-bound reads only. The client must present its original cut for follow-up reads.
import { writableProjects, completionReview } from '../lib/roadmap-service.js';
import { exportRelationships } from '../lib/roadmap-reader/relationships.js';
import { documentAt } from '../lib/roadmap-reader/snapshot.js';

import { readerCuts, run, captureCut } from './roadmap-cuts.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { realpathSync } from 'node:fs';
import { bindRoadmaps, comparisonPeers } from '../lib/roadmap-reader/composition.js';
import { portfolioSources } from './roadmap-sources.js';
import { noRoadmapYet, NO_ROADMAP_YET } from '../lib/roadmap-start.js';

export function attachLocalReader(app, workspaces, env = process.env) {
  let sources;
  try {
    sources = portfolioSources(workspaces, env.COMPOSE_ROADMAP_SOURCES);
  } catch {
    // The missing path may have its own configured ID. Basenames and the
    // default registry cannot prove which workspace the operator selected.
    console.warn('[compose] Portfolio unavailable. Check COMPOSE_ROADMAP_SOURCES and restart.');
    sources = { sourceConfigFailed: true };
  }
  attachReader(app, sources);
}

const PAGE = 10;

/** An enrolled roadmap kept its old text under old IDs. Every place in a committed plan that names one says today's ID. */
function currentNames(value, resolve) {
  if (!resolve) return value;
  const name = (id) => resolve.get(id) ?? id;
  const row = (r) => r && { ...r, depends_on: r.depends_on.map(name).sort() };
  const change = (c) => ({ ...c, id: name(c.id), before: row(c.before), after: row(c.after) });
  return {
    ...value,
    ...(value.changes && { changes: value.changes.map(change) }),
    ...(value.omitted && { omitted: value.omitted.map(name) }),
    ...(value.earlier && { earlier: value.earlier.map((r) => ({ ...row(r), id: name(r.id) })) }),
    ...(value.later && { later: value.later.map((r) => ({ ...row(r), id: name(r.id) })) }),
  };
}

/**
 * One page of committed plans. Records come first, an enrolled roadmap goes on with the text it was imported from. Every
 * plan is noted with its kind, so a later request can name it and only plans of one kind are compared.
 */
async function revisionPage(entry, before) {
  const { snapshot } = entry;
  const { records, path, resolve } = snapshot;
  entry.issued ??= new Map();
  const from = before && entry.issued.get(before).kind;
  let revisions = [], full = false;
  if (records && from !== 'text') {
    const expected = records.combined ? [...new Set(snapshot.data.features.map((row) => row.project))] : [];
    revisions = await run({ records, head: before ?? records.head, expected: before ? [] : expected });
    full = revisions.length === PAGE;
  }
  if (path && !full) {
    const text = await run({ path, head: from === 'text' ? before : snapshot.head });
    full = text.length === PAGE;
    revisions = [...revisions, ...text.map((r) => currentNames(r, resolve))];
  }
  for (const { sha, kind = 'text' } of revisions)
    if (!entry.issued.has(sha)) entry.issued.set(sha, { kind, at: entry.issued.size });
  return { revisions, next: full ? revisions.at(-1).sha : null };
}

/** What the projects themselves say about the copies this roadmap keeps of their items, where that differs. */
async function ownerStatuses(root, resolve) {
  try {
    const nodes = bindRoadmaps(root, resolve);
    if (!nodes[0]?.member.workspaces.some((w) => w.links?.length)) return new Map();
    const { workspaces } = await run({ composition: nodes });
    return new Map(workspaces[0].links.filter((l) => l.drift)
      .map((l) => [l.copy ?? l.code, { workspace: l.workspace, status: l.status }]));
  } catch (error) {
    // The Portfolio tab says why. This roadmap alone stays readable.
    console.warn('[roadmap reader] copies of other projects not compared:', error.message);
    return new Map();
  }
}

export function attachReader(app, {
  resolveKnownWorkspace = () => null, comparisonBindings = () => [], sourceConfigFailed = false,
} = {}) {
  const cuts = readerCuts(app);
  const route = '/api/roadmap/reader';
  const builds = '/api/builds/activity';
  const units = '/api/units/:id/activity';
  app.get(
    [
      builds,
      units,
      route,
      route + '/composition',
      route + '/comparison',
      route + '/activity',
      route + '/history',
      route + '/history/plans',
      route + '/file',
      route + '/export',
    ],
    async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const { id, root } = req.workspace ?? {};
      if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.sendStatus(409);
      const expired = () =>
        res.status(409).json({ error: 'The source changed or this snapshot expired. Reload the roadmap.' });
      try {
        const comparing = req.path === route + '/comparison';
        if (comparing || req.path === route + '/composition') {
          const invalid = () => res.status(400).json({ error: 'Select distinct independent roadmaps open on this server.' });
          const { reading } = req.query;
          if (reading !== undefined && (typeof reading !== 'string' || !/^[a-f0-9]{32}$/.test(reading))) return invalid();
          if (Object.keys(req.query).some(k => k !== 'cut' && k !== 'reading' && !(comparing && k === 'peers'))) return invalid();
          const saved = cuts.get(req.query.cut);
          if (!saved || saved.root !== root || saved.id !== id) return expired();
          if (sourceConfigFailed) return res.status(503).json({
            code: 'PORTFOLIO_SOURCE_CONFIG',
            error: 'Check COMPOSE_ROADMAP_SOURCES and restart the local server.',
          });
          const gone = () => res.status(410).json({ error: 'The initiative reading is no longer available.' });
          const held = reading && heldInitiative(app, req, reading);
          if (reading && !held) return gone();
          const physical = realpathSync(root);
          if (physical !== (saved.snapshot.root ?? saved.snapshot.physicalRoot)) return expired();
          const peers = () => comparisonPeers(physical, comparisonBindings());
          const choices = () => {
            const available = peers();
            const planningOnly = [...available.values()].filter(w => w.portfolioOnly).map(w => w.id);
            return { peers: [...available.keys()], ...(planningOnly.length && { planningOnly }) };
          };
          const bind = () => {
            const family = bindRoadmaps(root, resolveKnownWorkspace);
            if (!comparing) return !family.length && held
              ? [{ id: deriveId({ root }).id, root: physical, openedAs: root }] : family;
            if (family.length || typeof req.query.peers !== 'string') return null;
            const ids = req.query.peers.split(',');
            const allowed = peers();
            if (ids.length > 63 || new Set(ids).size !== ids.length || ids.some(k => !allowed.has(k))) return null;
            return [{ id: deriveId({ root }).id, root: physical, openedAs: root }, ...ids.sort().map(k => allowed.get(k))];
          };
          const composition = bind();
          if (!composition) return invalid();
          if (!composition.length) return res.json({ workspaces: [], ...choices() });
          if (composition[0].id !== saved.snapshot.data.workspace) return expired();
          const result = await run({ composition, held });
          if (held && heldInitiative(app, req, reading) !== held) return gone();
          if (held && !comparing && !composition[0].member) Object.assign(result, choices());
          if (
            cuts.get(req.query.cut) !== saved || realpathSync(root) !== physical ||
            result.workspaces[0].revision !== saved.snapshot.data.revision ||
            JSON.stringify(composition) !== JSON.stringify(bind())
          )
            return expired();
          return res.json(comparing ? { ...result, comparison: true } : result);
        }
        if (req.path === route) {
          const taken = await captureCut(app, root, id).catch((err) => {
            if (noRoadmapYet(root)) return null;
            throw err;
          });
          // 404 = there is none, 500 = there is one and it could not be read. The screens tell the two apart.
          if (!taken) return res.status(404).json({ code: 'NO_ROADMAP', error: NO_ROADMAP_YET });
          const { snapshot } = taken;
          const owners = sourceConfigFailed ? new Map() : await ownerStatuses(root, resolveKnownWorkspace);
          const owned = withOwnership(root, snapshot.data);
          if (owners.size) owned.features = owned.features.map((row) =>
            owners.has(row.id) ? { ...row, ownerSays: owners.get(row.id) } : row);
          return res.json({ ...owned, writableProjects: writableProjects(root, snapshot.data),
            completionReview: completionReview(root, snapshot.data) });
        }
        const entry = cuts.get(req.query.cut);
        if (!entry || entry.root !== root || entry.id !== id) return expired();
        const { snapshot } = entry;
        if (req.path === route + '/activity' || req.path === builds || req.params.id !== undefined) {
          const { workspace, project, portfolio, cut, revision, features, execution } = snapshot.data;
          const activity = {
            workspace,
            project,
            portfolio: !!portfolio,
            cut,
            revision,
            execution,
            enrollment: snapshot.data.enrollment,
            features: features.map(({ id, project, aliases, ambiguous, invalidRecord }) => ({
              aliases,
              id,
              project,
              ambiguous,
              invalidRecord,
            })),
          };
          if (!entry.reading) entry.reading = run({ root, activity }).finally(() => delete entry.reading);
          const report = await entry.reading;
          if (cuts.get(cut) !== entry) return expired();
          const { job } = req.query;
          const unit = req.params.id ?? req.query.unit;
          if (req.params.id && req.query.unit && unit !== req.query.unit) return res.sendStatus(400);
          if ([unit, job].some((v) => v !== undefined && (typeof v !== 'string' || !v.trim())))
            return res.sendStatus(400);
          if (unit || job)
            return res.json({
              ...report,
              filtered: true,
              rows: report.rows.filter((r) => (!unit || r.unit === unit) && (!job || r.job === job)),
            });
          return res.json(report);
        }
        if (req.path === route + '/export') {
          res.attachment('roadmap-relationships.json');
          return res.json(exportRelationships(snapshot.data));
        }
        if (req.path === route + '/history') {
          // Only continue from a baseline this cut already returned. Client input never selects a Git ref.
          const { before } = req.query;
          entry.pages ??= new Map();
          entry.cursors ??= new Set();
          if (before !== undefined && !entry.cursors.has(before)) return res.sendStatus(400);
          if (!entry.pages.has(before)) {
            entry.pages.set(
              before,
              revisionPage(entry, before).catch((e) => {
                entry.pages.delete(before);
                throw e;
              }),
            );
          }
          const { revisions, next } = await entry.pages.get(before);
          if (before && revisions[0]?.sha !== before) return expired();
          if (next) entry.cursors.add(next);
          return res.json({ ...(before ? {} : snapshot.history), revisions, next });
        }
        if (req.path === route + '/history/plans') {
          // Both plans were named by this cut before, the later one first. Client input never selects a Git ref.
          const [old, recent] = [req.query.old, req.query.recent].map((sha) => entry.issued?.get(sha));
          if (!old || !recent || old.at <= recent.at) return res.sendStatus(400);
          if (old.kind !== recent.kind) return res.json({ readable: false, reason: 'source' });
          const plans = await run({
            ...(old.kind === 'records' ? { records: snapshot.records } : { path: snapshot.path }),
            plans: { old: req.query.old, recent: req.query.recent },
          });
          if (cuts.get(req.query.cut) !== entry) return expired();
          if (!plans.readable) return res.json({ readable: false, reason: 'unread' });
          return res.json({ kind: old.kind, ...(old.kind === 'text' ? currentNames(plans, snapshot.resolve) : plans) });
        }
        const file = documentAt(snapshot, req.query.id, req.query.name);
        if (file?.changed) return expired();
        if (file) return res.json(file);
      } catch (err) {
        console.warn('[roadmap reader]', err.message);
        return res.status(500).json({ error: 'Source unavailable for this workspace.' });
      }
      res.status(404).json({ error: 'Source unavailable for this workspace.' });
    },
  );
}
