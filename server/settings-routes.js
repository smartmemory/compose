/**
 * settings-routes.js: the settings of a project over HTTP. Shapes: contracts/settings.schema.json.
 *
 *   GET    /api/settings              values in effect, their version, scope and origin, and the draft
 *   PATCH  /api/settings              partial update, `revision` = the version it was made on
 *   POST   /api/settings/reset        reset all or a section, `revision` as above
 *   PUT    /api/settings/draft        keep a change of rules or project defaults, not in effect
 *   POST   /api/settings/draft/apply  put it into effect
 *   DELETE /api/settings/draft        throw it away
 */

import { fromPhone } from './auth-middleware.js';

const CONFLICTS = new Set(['SETTINGS_CHANGED', 'DRAFT_CHANGED']);

/**
 * @param {object} app Express app
 * @param {{ settingsStore: object, broadcastMessage: function }} deps
 */
export function attachSettingsRoutes(app, { settingsStore, broadcastMessage }) {
  // A refused change tells the open pages too: Settings then shows the reason in place, not only in the error line.
  const refuse = (res, err, otherwise) => {
    const unreadable = err.code === 'SETTINGS_UNREADABLE';
    const conflict = CONFLICTS.has(err.code);
    const settings = unreadable || conflict ? settingsStore.get() : null;
    if (settings) broadcastMessage({ type: 'settingsUpdated', settings });
    const status = settings ? 409 : err.code === 'SETTINGS_NOT_WRITTEN' ? 500 : otherwise;
    res.status(status).json({ error: err.message, ...(err.code ? { code: err.code } : {}), ...(conflict ? { settings } : {}) });
  };

  /** One write: the new settings go to the caller and to every open page. */
  const write = (change) => (req, res) => {
    try {
      const settings = change(req.body ?? {});
      broadcastMessage({ type: 'settingsUpdated', settings });
      res.json(settings);
    } catch (err) {
      refuse(res, err, 400);
    }
  };

  app.get('/api/settings', (_req, res) => {
    res.json(settingsStore.get());
  });

  // What happens at the limit of a feature is not a phone's to change, also not by putting everything back to the defaults.
  const limitRuleSaved = () => settingsStore.get().fields['budget.at_ceiling']?.origin === 'saved';
  const limitRuleNotByPhone = (touches) => (req, res, next) => (fromPhone(req) && touches(req.body ?? {})
    ? res.status(403).json({ error: 'What happens at the limit of a feature can be changed only on the computer Compose runs on.' }) : next());

  app.patch('/api/settings', limitRuleNotByPhone((body) => Object.hasOwn(body, 'budget')), write(({ revision, ...patch }) => settingsStore.update(patch, { revision })));
  app.post('/api/settings/reset', limitRuleNotByPhone(({ section }) => (section ? section === 'budget' : limitRuleSaved())), write(({ section, revision }) => settingsStore.reset(section || undefined, { revision })));

  const notByPhone = (req, res, next) => (fromPhone(req)
    ? res.status(403).json({ error: 'A draft of the rules can be changed only on the computer Compose runs on.' }) : next());
  app.put('/api/settings/draft', notByPhone, write(({ changes, ...seen }) => settingsStore.saveDraft(changes, seen)));
  app.post('/api/settings/draft/apply', notByPhone, write((seen) => settingsStore.applyDraft(seen)));
  app.delete('/api/settings/draft', notByPhone, write((seen) => settingsStore.discardDraft(seen)));
}
