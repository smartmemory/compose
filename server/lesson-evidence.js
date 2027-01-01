import { changeLesson, readLessonEvidence } from '../lib/lesson-evidence.js';
import { requireSensitiveToken } from './security.js';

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

  // A person's proposal, decision, review or withdrawal. The desktop token only: a paired phone gets no right here.
  app.post('/api/process/lessons', requireSensitiveToken, async (req, res) => {
    res.set('Cache-Control','private, no-store');
    const { root, id } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id)
      return res.status(409).json({ error:'This page shows another project. Open the project again, then decide.' });
    try {
      const receipt = await changeLesson(root, req.body);
      res.json({ saved:true, ...receipt });
    } catch (error) {
      res.status(error.status ?? 503).json({ error:error.status ? error.message : 'Nothing is known to be saved.' });
    }
  });
}
