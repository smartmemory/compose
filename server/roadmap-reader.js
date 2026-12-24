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
          const { snapshot } = await captureCut(app, root, id);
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
          if (snapshot.data.portfolio && !snapshot.path)
            return res.json({ ...snapshot.history, revisions: [], next: null });
          // Only continue from a baseline this cut already returned. Client input never selects a Git ref.
          const { before } = req.query;
          entry.pages ??= new Map();
          entry.cursors ??= new Set();
          if (before !== undefined && !entry.cursors.has(before)) return res.sendStatus(400);
          if (!entry.pages.has(before)) {
            entry.pages.set(
              before,
              run({ path: snapshot.path, head: before ?? snapshot.head }).catch((e) => {
                entry.pages.delete(before);
                throw e;
              }),
            );
          }
          let revisions = await entry.pages.get(before);
          if (snapshot.resolve)
            revisions = revisions.map((r) => ({
              ...r,
              changes: r.changes?.map((c) => ({ ...c, id: snapshot.resolve.get(c.id) ?? c.id })),
            }));
          if (before && revisions[0]?.sha !== before) return expired();
          const next = revisions.length === 10 ? revisions.at(-1).sha : null;
          if (next) entry.cursors.add(next);
          return res.json({ ...(before ? {} : snapshot.history), revisions, next });
        }
        const file = documentAt(snapshot, req.query.id, req.query.name);
        if (file?.changed) return expired();
        if (file) return res.json(file);
      } catch (err) {
        console.warn('[roadmap reader]', err.message);
      }
      res.status(404).json({ error: 'Source unavailable for this workspace.' });
    },
  );
}
