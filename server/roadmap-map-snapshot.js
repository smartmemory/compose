// Project an enrolled roadmap into the original block/feature/task routes.
// The address keeps historical IDs. Status, placement and titles come from
// the exact same snapshot as Records. Never rebuild from a retired source.
import { join } from 'node:path';
import { realpathSync, readFileSync } from 'node:fs';
import { deriveId } from '../lib/discover-workspaces.js';
import { buildMap } from '../lib/roadmap-map.js';
import { guardedFile } from '../lib/roadmap-entry-read.js';
import { liveRecordsConfig } from '../lib/roadmap-live-records.js';
import { screenAnnotations } from '../lib/roadmap-screen-read.js';
import { fileVersion as version } from '../lib/roadmap-reader/file-version.js';
import { captureCut, signature } from './roadmap-cuts.js';

function project(snapshot, root, documentAt) {
  const { data } = snapshot;
  if (!data.enrollment) throw Error('Enrollment changed');
  const idByFeature = new Map(),
    keys = new Set();
  const identify = (row) => {
    const id = row.legacyId ?? row.code;
    if (!id || keys.has(id)) throw Error('Ambiguous legacy map identity');
    keys.add(id);
    idByFeature.set(row.id, id);
    return { ...row, id, canonicalId: row.id };
  };
  const features = data.features.map(identify);
  const archived = data.references.map(identify);
  const tasks = data.tasks.map((task) => ({ ...task, parent: idByFeature.get(task.parent) ?? task.parent }));
  const map = buildMap([...data.blocks, ...features, ...tasks], { not_parsed: data.skipped });
  const unmatched = tasks
    .filter((t) => !map.featureById.has(t.parent))
    .map((t) => ({ id: t.id, parent: t.parent, reason: 'Missing current feature' }));
  const live = liveRecordsConfig(root);
  const scope = {
    workspace: data.workspace,
    project: data.project,
    cut: data.cut,
    revision: data.revision,
    at: data.at,
    blocks: data.blocks.length,
    features: features.length,
    tasks: tasks.length,
    archived: data.references.length,
    excluded: data.skipped.length,
    unmatchedTasks: unmatched.length,
    sourceChanged: data.importSummary?.sourceChanged === true,
  };
  return {
    path: data.importSummary?.source,
    unmatched,
    scope,
    snapshot,
    document: (id, name) => documentAt(snapshot, id, name),
    // Archived prerequisites stay reachable without counting as current work.
    archive: buildMap([{ level: 'block', id: '@archive', title: 'Archived prerequisites' }, ...archived]),
    src: { map, enrolled: true, ...screenAnnotations(live.records), workspaceRoot: root },
  };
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
      if (!version(pointer) || !JSON.parse(readFileSync(guardedFile(pointer, root), 'utf8')).enrollment) {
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
      return res.status(503).json({ error: 'Canonical roadmap unavailable. Check enrollment and reload.' });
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
