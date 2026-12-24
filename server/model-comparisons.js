/** GET /api/process/comparisons: the model comparisons kept in the open project (COMP-ROOM-LEARNING). Read only, local only. */
import { readComparisons } from '../lib/experiment-comparison.js';
import { resolveFeaturesPath } from '../lib/project-paths.js';

export function attachModelComparisons(app) {
  app.get('/api/process/comparisons', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { root, id } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.sendStatus(409);
    if (Object.keys(req.query).length) return res.sendStatus(400);
    try {
      res.json({ workspaceId: id, observedAt: new Date().toISOString(), ...readComparisons(root, resolveFeaturesPath(root)) });
    } catch (error) {
      console.warn('[model-comparisons] not read:', error.message);
      res.sendStatus(503);
    }
  });
}
