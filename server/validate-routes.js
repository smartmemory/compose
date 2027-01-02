/**
 * validate-routes.js — Read-only cross-artifact validation REST API (COMP-PARITY-6).
 *
 * Route:
 *   GET /api/validate?scope=feature|project&featureCode=<CODE>
 *     Surfaces `compose validate` (lib/feature-validator.js validateFeature/
 *     validateProject) as structured JSON for the cockpit Validate view.
 *     Read-only; local-only (no network xref resolution); degrades, never 500s.
 *     `version` is the version of the project that was checked (server/work-version.js). `composeVersion` is
 *     the version of the Compose that ran the check, as /api/health reports it (never for a remote client). For a feature,
 *     `review` names the version under review, its findings with the commits they were made for and what
 *     is still missing (COMP-ROOM-REVIEW B-VA); a remote client gets no `review`. An answer with
 *     `unavailable` has `findings: null`: nothing was checked, which is not the same as nothing found.
 *     Contract: docs/features/COMP-ROOM-REVIEW/review-evidence-contract.json.
 *
 * Deliberately NOT under an auth-allowlisted prefix (mirrors health-routes.js):
 * non-allowlisted → default-deny in remote mode, open on localhost.
 *
 * Reuses (no logic fork): lib/feature-validator.js validateFeature/validateProject.
 */
import { workVersion as defaultWorkVersion } from './work-version.js';
import { reviewSummary as defaultReviewSummary } from '../lib/review-view.js';
import { fromPhone } from './auth-middleware.js';
import { runningIdentity as defaultRunningIdentity } from '../lib/release-identity.js';
import { healthIdentity } from './release-record.js';
import {
  validateFeature as defaultValidateFeature,
  validateProject as defaultValidateProject,
} from '../lib/feature-validator.js';

const SEVERITIES = ['error', 'warning', 'info'];

/** Group a findings array into { error: n, warning: n, info: n }. */
export function summarizeFindings(findings = []) {
  const by = { error: 0, warning: 0, info: 0 };
  for (const f of findings) {
    if (by[f?.severity] !== undefined) by[f.severity] += 1;
  }
  return by;
}

/**
 * @param {import('express').Express} app
 * @param {object} [deps]
 * @param {Function} [deps.validateFeature] — injectable (default: lib validator)
 * @param {Function} [deps.validateProject] — injectable (default: lib validator)
 */
export function attachValidateRoutes(app, {
  validateFeature = defaultValidateFeature,
  validateProject = defaultValidateProject,
  workVersion = defaultWorkVersion,
  reviewSummary = defaultReviewSummary,
  runningIdentity = defaultRunningIdentity,
  remote = false,
} = {}) {
  app.get('/api/validate', async (req, res) => {
    const root = req.workspace?.root;
    if (!root) {
      // No workspace to validate — a guarded failure, not a 500.
      return res.json({ scope: null, findings: null, bySeverity: null, unavailable: true });
    }
    const scope = req.query.scope === 'feature' ? 'feature' : 'project';
    const featureCode = typeof req.query.featureCode === 'string' ? req.query.featureCode : null;

    if (scope === 'feature' && !featureCode) {
      return res.status(400).json({ error: 'scope=feature requires featureCode' });
    }

    try {
      // Read before the check: files that change while it runs must not make its answer look newer than it is.
      const version = workVersion(root, featureCode);
      const result = scope === 'feature'
        ? await validateFeature(root, featureCode)        // local-only; no `external`
        : await validateProject(root, {});                // local-only; no `external`
      const findings = Array.isArray(result.findings) ? result.findings : [];
      // Pass the validator result through verbatim + add the severity rollup.
      const review = scope === 'feature' && !remote && !fromPhone(req) ? { review: reviewSummary(root, featureCode, req.workspace.id) } : {};
      const composeVersion = healthIdentity(remote || fromPhone(req), runningIdentity).running?.version;
      return res.json({ ...result, bySeverity: summarizeFindings(findings), version, ...(composeVersion && { composeVersion }), ...review });
    } catch (err) {
      // validateCode throws INVALID_INPUT on a malformed feature code → 400.
      if (err && err.code === 'INVALID_INPUT') {
        return res.status(400).json({ error: err.message });
      }
      // Any other failure degrades to a non-500 unavailable body.
      return res.json({ scope, feature_code: featureCode, findings: null, bySeverity: null, unavailable: true, error: err?.message || 'validate failed' });
    }
  });
}
