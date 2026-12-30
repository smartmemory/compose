import { requireSensitiveToken } from './security.js';
import { roadmapService } from '../lib/roadmap-service.js';
import { recoverFiling } from '../lib/filing-recovery.js';

export function attachRoadmapChanges(app) {
  for (const action of ['preview', 'apply', 'recover-filing']) {
    app.post('/api/roadmap/' + action, requireSensitiveToken, (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      const { id, root } = req.workspace ?? {};
      if (!root || !id || req.get('X-Compose-Workspace-Id') !== id || req.body?.workspace !== id)
        return res.status(409).json({ error: 'Workspace changed' });
      try {
        if (action === 'recover-filing') return res.json(recoverFiling(root, req.body));
        return res.json(roadmapService(root, action, req.body));
      } catch (error) {
        // An item of another workspace is a refusal with a reason. Every other code is a fault of the store.
        if ((error.code && error.code !== 'ROADMAP_MEMBERSHIP') || error instanceof SyntaxError)
          return res.status(503).json({ error: 'Roadmap store unavailable' });
        const status = /denied|approval/.test(error.message)
          ? 403
          : /changed|conflict|retry/.test(error.message)
            ? 409
            : 400;
        return res.status(status).json({ error: error.message, ...(error.detail && { detail: error.detail }) });
      }
    });
  }
}
