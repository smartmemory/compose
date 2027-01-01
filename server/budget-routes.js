/**
 * budget-routes.js: the budget of one feature over HTTP. Shapes: contracts/feature-budget.schema.json.
 *
 *   GET    /api/lifecycle/budget?featureCode=  rounds and time, and apart from them the measured spend, the limit and the unpriced calls
 *   GET    /api/lifecycle/budget/limits        the features whose limit is reached, for the warning that stays
 *   PUT    /api/lifecycle/budget/ceiling       set or change the limit, `revision` = the version the person saw
 *   DELETE /api/lifecycle/budget/ceiling       take it away, `revision` as above
 */
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { notEnded, recordOfFeature, withFeatureRecord } from '../lib/build-record.js';
import { buildStateView } from '../lib/build-stop.js';
import { isFeatureCode } from '../lib/feature-code.js';
import { isKnownFeature } from '../lib/known-feature.js';
import { reachedLimits, readFeatureBudget, removeCeiling, setCeiling } from '../lib/feature-budget.js';
import { fromPhone } from './auth-middleware.js';
import { personName } from './person-name.js';

// ── 1. Words and answers of a refusal ────────────────────────────────────────

const UNREADABLE = 'The budget of this feature cannot be read. The terminal where Compose runs shows the reason.';
const LIMITS_UNREADABLE = 'The limits of the features cannot be read. The terminal where Compose runs shows the reason.';
const NOT_WRITTEN = 'This was not saved. What was set before still applies. The terminal where Compose runs shows the reason.';
const NOT_BY_PHONE = 'The limit of a feature can be changed only on the computer Compose runs on.';

/**
 * The build of this feature as Builds shows it, or null. A paused run with an open stop is not one that can go on, and a run
 * whose program is gone is not at work. Paths and process details stay here.
 */
function attemptOf(record, dataDir) {
  const view = buildStateView(record, dataDir);
  if (!view || !notEnded(view)) return null;
  const text = v => typeof v === 'string' && v.trim() ? v : null;
  return { flowId: text(view.flowId), mode: text(view.mode) ?? 'feature',
    status: text(view.status), startedAt: text(view.startedAt) };
}

function refusal(status, error) {
  return Object.assign(new Error(error), { status });
}

/** What the request names, checked like its neighbours: the feature is one of this project and the version is the one seen. */
function requireChange(req, store, root) {
  const { featureCode, revision } = req.body ?? {};
  if (fromPhone(req)) throw refusal(403, NOT_BY_PHONE);
  if (!isFeatureCode(featureCode)) throw refusal(400, 'A valid featureCode is required.');
  if (!Number.isInteger(revision) || revision < 0) throw refusal(400, 'The version of the budget this change was made on is required.');
  // A feature on the roadmap may have no item yet.
  if (!store.getItemByFeatureCode(featureCode) && !isKnownFeature(root, featureCode)) throw refusal(404, 'This project has no such feature.');
  return { featureCode, revision, by: personName(req.body.by) };
}

// ── 2. Routes ────────────────────────────────────────────────────────────────

/**
 * @param {object} app Express app
 * @param {{ store: object, projectRoot: string, settingsStore?: object, broadcastMessage: function }} deps
 */
export function attachBudgetRoutes(app, { store, projectRoot, settingsStore, broadcastMessage }) {
  const composeDir = path.join(projectRoot, '.compose');
  const dataDir = path.join(composeDir, 'data');
  const read = featureCode => ({
    ...readFeatureBudget(projectRoot, featureCode, settingsStore?.get()),
    attempt: attemptOf(recordOfFeature(dataDir, featureCode), dataDir),
  });

  /** The budget as it is now, to every open page too: after a refusal the page shows what somebody else set. */
  const tell = (featureCode) => {
    const budget = read(featureCode);
    broadcastMessage({ type: 'featureBudgetUpdate', featureCode, budget });
    return budget;
  };

  const refuse = (res, err, featureCode) => {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === 'CeilingAmountInvalid') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'CeilingChanged' || err.code === 'BudgetAttemptChanged') {
      return res.status(409).json({ error: err.message, code: err.code, budget: tell(featureCode) });
    }
    console.error(`[budget] WARNING the limit of ${featureCode} was not saved: ${err.message}`);
    return res.status(500).json({ error: NOT_WRITTEN });
  };

  const write = (change) => (req, res) => {
    let seen;
    try {
      seen = requireChange(req, store, projectRoot);
      // Omitted and explicit null both mean no active build was observed.
      // Compare under lock so an old client cannot silently follow a new run.
      withFeatureRecord(dataDir, seen.featureCode, record => {
        if (!isDeepStrictEqual(req.body.expectedAttempt ?? null, attemptOf(record, dataDir))) {
          throw Object.assign(new Error('The build changed. Nothing was saved. Review the current build before changing its limit.'),
            { code: 'BudgetAttemptChanged' });
        }
        change(seen, req.body);
      });
    } catch (err) { return refuse(res, err, seen?.featureCode); }
    return res.json(tell(seen.featureCode));
  };

  app.get('/api/lifecycle/budget', (req, res) => {
    const { featureCode } = req.query;
    if (!featureCode) return res.status(400).json({ error: 'featureCode query param is required' });
    try {
      return res.json(read(featureCode));
    } catch (err) {
      console.error(`[budget] WARNING the budget of ${featureCode} cannot be read: ${err.message}`);
      return res.status(500).json({ error: UNREADABLE });
    }
  });

  app.get('/api/lifecycle/budget/limits', (_req, res) => {
    try {
      const limits = reachedLimits(projectRoot, settingsStore?.get())
        .map((limit) => ({ ...limit, title: store.getItemByFeatureCode(limit.featureCode)?.title ?? null }));
      return res.json({ limits });
    } catch (err) {
      console.error(`[budget] WARNING the limits of the features cannot be read: ${err.message}`);
      return res.status(500).json({ error: LIMITS_UNREADABLE });
    }
  });

  app.put('/api/lifecycle/budget/ceiling', write(({ featureCode, ...seen }, { usd }) => setCeiling(composeDir, featureCode, { usd, ...seen })));
  app.delete('/api/lifecycle/budget/ceiling', write(({ featureCode, ...seen }) => removeCeiling(composeDir, featureCode, seen)));
}
