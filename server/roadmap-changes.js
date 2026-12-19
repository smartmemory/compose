import { requireSensitiveToken } from './security.js';
import { roadmapService } from '../lib/roadmap-service.js';

export function attachRoadmapChanges(app) {
  for (const action of ['preview', 'apply']) {
    app.post('/api/roadmap/' + action, requireSensitiveToken, (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const { id, root } = req.workspace ?? {};
      if (!root || !id || req.get('X-Compose-Workspace-Id') !== id || req.body?.workspace !== id)
        return res.status(409).json({ error: 'Workspace changed' });
      try {
        return res.json(roadmapService(root, action, req.body));
      } catch (error) {
        if (error.code || error instanceof SyntaxError)
          return res.status(503).json({ error: 'Roadmap store unavailable' });
        const status = /denied|approval/.test(error.message)
          ? 403
          : /changed|conflict|retry/.test(error.message)
            ? 409
            : 400;
        return res.status(status).json({ error: error.message });
      }
    });
  }
}
