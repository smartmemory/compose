// Local, workspace-bound reads only. The client must present its original cut for follow-up reads.
import { Worker } from 'node:worker_threads';
import { projectRoadmap, exportRelationships } from '../lib/roadmap-reader/relationships.js';
import { documentAt } from '../lib/roadmap-reader/snapshot.js';

function run(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../lib/roadmap-reader/worker.js', import.meta.url), {
      workerData,
      execArgv: [],
    });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Reader exited')));
  });
}

export function attachReader(app) {
  const cuts = new Map(),
    loading = new Map();
  const route = '/api/roadmap/reader';
  app.get([route, route + '/history', route + '/file', route + '/export'], async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { id, root } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.sendStatus(409);
    const expired = () =>
      res.status(409).json({ error: 'The source changed or this snapshot expired. Reload the roadmap.' });
    try {
      if (req.path === route) {
        if (!loading.has(root))
          loading.set(
            root,
            run({ root })
              .then((snapshot) => ({ ...snapshot, data: projectRoadmap(snapshot.data) }))
              .finally(() => loading.delete(root)),
          );
        const snapshot = await loading.get(root);
        cuts.set(snapshot.data.cut, { root, id, snapshot });
        if (cuts.size > 6) cuts.delete(cuts.keys().next().value);
        return res.json(snapshot.data);
      }
      const entry = cuts.get(req.query.cut);
      if (!entry || entry.root !== root || entry.id !== id) return expired();
      const { snapshot } = entry;
      if (req.path === route + '/export') {
        res.attachment('roadmap-relationships.json');
        return res.json(exportRelationships(snapshot.data));
      }
      if (req.path === route + '/history') {
        if (snapshot.data.portfolio) return res.json({ ...snapshot.history, revisions: [], next: null });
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
        const revisions = await entry.pages.get(before);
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
  });
}
