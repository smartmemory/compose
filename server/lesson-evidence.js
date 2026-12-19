import { readLessonEvidence } from '../lib/lesson-evidence.js';

export function attachLessonEvidence(app) {
  app.get('/api/process/lessons', async (req, res) => {
    res.set('Cache-Control','private, no-store');
    const { root, id } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.sendStatus(409);
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    try {
      const history = await readLessonEvidence(root, {}, controller.signal);
      if (!res.destroyed) res.json({ workspaceId:id, observedAt:new Date().toISOString(), ...history });
    } catch {
      if (!res.destroyed) res.sendStatus(503);
    }
  });
}
