/**
 * devin-switch-routes.js: the switch in Settings that allows Devin in builds.
 *
 *   GET  /api/settings/devin   {available, on, path, problem, warning, refusal, mayChange}
 *   POST /api/settings/devin   {on, warning}  the person's own answer, `warning` = the text they were shown when it goes on
 *
 * The value lives in the person's own Stratum config, for every project on the computer. Only Stratum reads and writes it
 * (lib/devin-switch.js). It is no project setting, so no draft, no reset and no file of a project reaches it, and no agent tool of
 * Compose calls this route. It does not go on while a build is at work: an agent in that build could be the one that asks.
 */
import { loadDevinSwitch } from '../lib/devin-switch.js';
import { buildAtWork as defaultBuildAtWork } from '../lib/build-work/at-work.js';
import { fromPhone } from './auth-middleware.js';
import { getTargetRoot } from './project-root.js';
import { requireSensitiveToken } from './security.js';

const PATH = '/api/settings/devin';

/** @param {object} app Express app. `load` and `buildAtWork` are replaced in tests, which must never reach the person's own file. */
export function attachDevinSwitchRoutes(app, { load = () => loadDevinSwitch({ cwd: getTargetRoot() }), buildAtWork = defaultBuildAtWork } = {}) {
  const view = (devin, req) => {
    const { on, path = null, problem = null } = devin.read();
    return { available: devin.available, on, path, problem, warning: devin.warning, refusal: devin.refusal(), mayChange: devin.available && !fromPhone(req) };
  };
  const safe = (answer) => async (req, res) => {
    try { await answer(req, res); } catch (error) {
      console.warn('[settings] WARNING: the switch for Devin: ' + error.message);
      res.status(500).json({ error: error.message });
    }
  };

  app.get(PATH, safe(async (req, res) => { res.json(view(await load(), req)); }));

  app.post(PATH, requireSensitiveToken, safe(async (req, res) => {
    if (fromPhone(req)) return res.status(403).json({ error: 'Devin can be allowed only on the computer Compose runs on.' });
    const { on, warning } = req.body ?? {};
    if (typeof on !== 'boolean') return res.status(400).json({ error: '"on" must be true or false.' });
    const devin = await load();
    const refuse = (error) => res.status(409).json({ error, state: view(devin, req) });
    if (!devin.available) return refuse('The installed Stratum has no switch for Devin. Nothing was changed.');
    if (on && warning !== devin.warning) return refuse('The warning about Devin has to be read first. Read it here and answer again. Nothing was changed.');
    const busy = on && buildAtWork();
    if (busy) return refuse('A build is running now (' + busy + '). Devin can be allowed when no build is running. Nothing was changed.');
    devin.set(on);
    console.warn('[settings] Devin in builds was turned ' + (on ? 'on' : 'off') + ' from the Settings page.');
    return res.json(view(devin, req));
  }));
}
