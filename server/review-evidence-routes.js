/**
 * review-evidence-routes.js: what is under review and what landed (COMP-ROOM-REVIEW 061, 101).
 *
 *   GET /api/review-evidence[?featureCode=CODE]          the work of one feature, else all work handed in for landing
 *   GET /api/review-evidence/compare?work=ID&from=N&to=N  two versions of one work with the evidence of each
 *
 * Contract: docs/features/COMP-ROOM-REVIEW/review-evidence-contract.json. Read only, on this computer only.
 * A record that cannot be read answers 503 with `unavailable`, never an empty list.
 */
import { compareVersions, readReviews } from '../lib/review-view.js';
import { validateFeature } from '../lib/feature-validator.js';

async function isUnknown(root, featureCode) {
  const { findings } = await validateFeature(root, featureCode);
  return findings.some((f) => f.kind === 'FEATURE_NOT_FOUND');
}

function failed(res, error) {
  if (error.code === 'INVALID_INPUT') return res.status(400).json({ error: error.message });
  if (error.code === 'SHARED_FEATURE_NAME') return res.status(409).json({ error: error.message, projects: error.projects });
  if (error.code === 'WORKSPACE_CHANGED') return res.status(409).json({ error: 'Workspace changed. Refresh.' });
  console.warn('[review] review record unavailable:', error.message);
  return res.status(503).json({ unavailable: true, error: 'The review record cannot be read right now.' });
}

const versionNumber = (value) => (/^[1-9]\d{0,5}$/.test(value ?? '') ? Number(value) : null);

export function attachReviewEvidenceRoutes(app, { remote = false, unknown = isUnknown } = {}) {
  if (remote) return;

  app.get('/api/review-evidence', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { root, id } = req.workspace ?? {};
    if (!root) return res.status(503).json({ unavailable: true, error: 'No workspace is open.' });
    const featureCode = String(req.query.featureCode ?? '').trim() || undefined;
    try {
      const answer = readReviews(root, { featureCode, workspace: id });
      if (featureCode && !answer.items.length && await unknown(root, featureCode)) {
        return res.status(404).json({ error: `There is no feature ${featureCode} here.` });
      }
      return res.json({ featureCode: featureCode ?? null, ...answer });
    } catch (error) { return failed(res, error); }
  });

  app.get('/api/review-evidence/compare', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { root, id } = req.workspace ?? {};
    if (!root) return res.status(503).json({ unavailable: true, error: 'No workspace is open.' });
    const from = versionNumber(req.query.from), to = versionNumber(req.query.to), work = String(req.query.work ?? '');
    if (!work || !from || !to) return res.status(400).json({ error: 'Choose two versions of one piece of work.' });
    try {
      const answer = compareVersions(root, { work, from, to, workspace: id });
      return answer ? res.json(answer) : res.status(404).json({ error: 'That work has no such version.' });
    } catch (error) { return failed(res, error); }
  });
}
