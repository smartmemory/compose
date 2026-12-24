/**
 * settings-routes.js — Settings REST API.
 *
 * Routes:
 *   GET    /api/settings        — current merged settings
 *   PATCH  /api/settings        — partial update
 *   POST   /api/settings/reset  — reset all or a section
 */

/**
 * @param {object} app — Express app
 * @param {{ settingsStore: object, broadcastMessage: function }} deps
 */
export function attachSettingsRoutes(app, { settingsStore, broadcastMessage }) {
  // A refused change tells the open pages too: Settings then shows the reason in place, not only in the error line.
  const refuse = (res, err, otherwise) => {
    const unreadable = err.code === 'SETTINGS_UNREADABLE';
    if (unreadable) broadcastMessage({ type: 'settingsUpdated', settings: settingsStore.get() });
    res.status(unreadable ? 409 : otherwise).json({ error: err.message });
  };

  app.get('/api/settings', (_req, res) => {
    res.json(settingsStore.get());
  });

  app.patch('/api/settings', (req, res) => {
    try {
      const updated = settingsStore.update(req.body);
      broadcastMessage({ type: 'settingsUpdated', settings: updated });
      res.json(updated);
    } catch (err) {
      refuse(res, err, 400);
    }
  });

  app.post('/api/settings/reset', (req, res) => {
    try {
      const section = req.body?.section || undefined;
      const updated = settingsStore.reset(section);
      broadcastMessage({ type: 'settingsUpdated', settings: updated });
      res.json(updated);
    } catch (err) {
      // AUDIT-2: reset() can now throw if the write fails; surface it as JSON
      // {error} (mirrors PATCH) so the client sees a failure instead of an
      // unhandled 500 that apiCall's res.json() cannot parse.
      refuse(res, err, 500);
    }
  });
}
