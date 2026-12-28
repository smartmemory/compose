// Project the workspace catalog into the original block/feature/task routes.
// The address keeps historical IDs. Status, placement and titles come from
// the exact same snapshot as Records. Never rebuild from a retired source.
import { join } from 'node:path';
import { realpathSync, readFileSync } from 'node:fs';
import { deriveId } from '../lib/discover-workspaces.js';
import { resolveFeaturesPath } from '../lib/project-paths.js';
import { noRoadmapYet } from '../lib/roadmap-start.js';
import { projectMap } from '../lib/roadmap-reader/map.js';
import { guardedFile } from '../lib/roadmap-entry-read.js';
import { liveRecordsConfig } from '../lib/roadmap-live-records.js';
import { screenAnnotations } from '../lib/roadmap-screen-read.js';
import { fileVersion as version } from '../lib/roadmap-reader/file-version.js';
import { captureCut, signature } from './roadmap-cuts.js';

function project(snapshot, root, documentAt) {
  const { data } = snapshot;
  if (!snapshot.recordVersions) throw Error('Roadmap source changed');
  const { map, ...metadata } = projectMap(data);
  const live = liveRecordsConfig(root);
  return {
    ...metadata,
    snapshot,
    document: (id, name) => documentAt(snapshot, id, name),
    src: {
      map,
      projected: true,
      ...(live ? screenAnnotations(live.records) : { ideas: new Map(), notSure: new Map() }),
      workspaceRoot: root,
    },
  };
}

function usesRecordFolders(root) {
  const file = join(root, '.compose/compose.json');
  if (!version(file)) return false;
  const config = JSON.parse(readFileSync(guardedFile(file, root), 'utf8'));
  return !config.paths?.roadmap && !config.roadmap?.records && !!version(resolveFeaturesPath(root));
}

function nothingYet(root) {
  try { return noRoadmapYet(root); } catch { return false; } // what cannot be read is a failed read
}

// Coalesce concurrent reads. Any canonical commit, pending intent or legacy
// source change expires this view. No cache entry can cross workspace roots.
export function mapSnapshots(getRoot) {
  return async (req, res, next) => {
    const root = getRoot();
    if (!root) return next();
    const pointer = join(root, '.compose/roadmap-portfolio.json');
    const stale = () => res.status(409).json({ error: 'The roadmap changed. Reload the map.' });
    try {
      // Keep configured file imports on their original route. A portfolio or
      // folder-owned roadmap already has a reader and must not fall back to a fixture.
      if (!version(pointer) && !usesRecordFolders(root)) {
        if (req.query.cut !== undefined) return stale();
        return next();
      }
      res.set('cache-control', 'no-store');
      const physical = realpathSync(root);
      const workspace = deriveId({ root: physical }).id;
      if (
        req.get('X-Compose-Workspace-Id') !== workspace ||
        (req.workspace && (req.workspace.id !== workspace || realpathSync(req.workspace.root) !== physical))
      )
        return stale();
      // Keep the portfolio schema and document machinery out of legacy reads.
      const { documentAt } = await import('../lib/roadmap-reader/snapshot.js');
      const entry = await captureCut(req.app, root, workspace, { map: true, cut: req.query.cut });
      if (
        !entry ||
        realpathSync(getRoot()) !== physical ||
        entry.snapshot.data.workspace !== workspace ||
        signature(root) !== entry.stamp
      )
        return stale();
      entry.view ??= project(entry.snapshot, physical, documentAt);
      req.roadmapSnapshot = entry.view;
      return next();
    } catch {
      // No item recorded yet is the normal state of a new project: the route behind says how a roadmap starts.
      if (req.query.cut === undefined && nothingYet(root)) return next();
      return res.status(503).json({ error: 'Roadmap unavailable. Check the workspace source and reload.' });
    }
  };
}

// Return supporting hits separately so old clients can never open an excluded
// line or an archived dependency as a current feature.
export function evidenceHits(view, { q, limit }) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const select = (rows, fields) => {
    const hits = words.length
      ? rows.filter((row) => {
          const text = fields(row).join(' ').toLowerCase();
          return words.every((word) => text.includes(word));
        })
      : [];
    return { total: hits.length, matches: hits.slice(0, limit) };
  };
  const archived = select(view.archive.features, (row) => [row.id, row.canonicalId, row.title, ...(row.aliases ?? [])]);
  archived.matches = archived.matches.map(({ id, canonicalId, title, status }) => ({ id, canonicalId, title, status }));
  return {
    archived,
    excluded: select(view.src.map.meta.not_parsed, (row) => [row.id, row.reason, row.text]),
    unmatched: select(view.unmatched, (row) => [row.id, row.parent]),
  };
}
