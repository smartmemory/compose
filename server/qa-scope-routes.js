/**
 * qa-scope-routes.js — Read-only QA-scope REST API (COMP-PARITY-10).
 *
 * Route:
 *   GET /api/qa-scope?featureCode=<CODE> — surfaces `compose qa-scope <CODE>`
 *     (diff-to-route mapping from COMP-QA) as structured JSON for the cockpit's
 *     QA Scope view. Maps the feature's recorded filesChanged → affected /
 *     adjacent routes via lib/qa-scoping.js. Read-only, no side effects.
 *
 * Not auth-gated (mirrors GET /api/environment-health): it reads only
 * feature.json + heuristic route mapping, no host paths leaked, no mutation.
 *
 * Degrade-never-fail: an unknown feature code answers { found:false }, a record that cannot be read
 * { found:true, unavailable:true } with a sentence, never a 500.
 *
 * `compared` names the commits of each version that was handed in for review or landing: { work, repository, from, to,
 * files, of }, `files` of `of` changed files named (null: Git does not confirm the commits). Their files join those a build
 * recorded. `compared: null`: no such version is on record. A remote client gets none, as in validate-routes.js.
 *
 * Reuses (no logic fork):
 *   - lib/feature-json.js  — readFeature(cwd, code)
 *   - lib/roadmap-reader/enrolled-feature.js — is the code in the enrolled roadmap
 *   - lib/qa-scoping.js    — mapFilesToRoutes(filesChanged,{cwd}), classifyRoutes(routes,knownRoutes)
 */
import { readFeature as defaultReadFeature } from '../lib/feature-json.js';
import { enrolledFeatures as defaultEnrolledFeatures, sharedName } from '../lib/roadmap-reader/enrolled-feature.js';
import { readReviews as defaultReadReviews } from '../lib/review-view.js';
import { fromPhone } from './auth-middleware.js';
import {
  mapFilesToRoutes as defaultMapFilesToRoutes,
  classifyRoutes as defaultClassifyRoutes,
} from '../lib/qa-scoping.js';

/** The commits and files of the current version of each work for this feature, from the review and landing records. */
function handedIn(readReviews, root, featureCode, workspace) {
  try {
    const rows = readReviews(root, { featureCode, workspace }).items.flatMap(({ title, version }) =>
      (version?.repositories ?? []).map(({ name, base, head, files }) => ({ work: title, repository: name, from: base.commit, to: head.commit, files })));
    return {
      compared: rows.length ? rows.map((row) => ({ ...row, files: row.files?.rows.length ?? null, of: row.files?.total ?? null })) : null,
      files: rows.flatMap(({ files }) => (files?.rows ?? []).flatMap(({ path, from }) => [path, from].filter(Boolean))),
    };
  } catch (error) {
    console.warn(`[qa-scope] WARNING the review and landing records of ${featureCode} were left out: ${error.message}`);
    return { compared: null, files: [], unread: true };
  }
}

/**
 * @param {import('express').Express} app
 * @param {object} [deps]
 * @param {Function} [deps.readFeature]      — (cwd, code) => FeatureJson|null
 * @param {Function} [deps.mapFilesToRoutes] — (filesChanged, {cwd}) => {affectedRoutes,unmappedFiles,framework,docsOnly}
 * @param {Function} [deps.classifyRoutes]   — (routes, allKnown) => {affected,adjacent}
 */
export function attachQaScopeRoutes(app, {
  readFeature = defaultReadFeature,
  mapFilesToRoutes = defaultMapFilesToRoutes,
  classifyRoutes = defaultClassifyRoutes,
  enrolledFeatures = defaultEnrolledFeatures,
  readReviews = defaultReadReviews,
  remote = false,
} = {}) {
  app.get('/api/qa-scope', (req, res) => {
    const featureCode = (req.query.featureCode || '').toString().trim();
    if (!featureCode) {
      return res.json({ found: false, error: 'featureCode required' });
    }

    const root = req.workspace?.root;
    if (!root) {
      return res.json({ found: false, error: 'no workspace root', featureCode });
    }

    // Also with a feature folder of that name: it says nothing about which of the projects it belongs to.
    const roadmap = enrolledFeatures(root), projects = roadmap.shared?.get(featureCode);
    if (projects) {
      return res.json({ found: true, unavailable: true, featureCode, error: sharedName(featureCode, projects) });
    }

    let feature, damaged = false;
    try {
      feature = readFeature(root, featureCode, undefined, ({ detail }) => {
        damaged = true;
        console.warn(`[qa-scope] WARNING the record of ${featureCode} could not be read: ${detail}`);
      });
    } catch (error) {
      console.warn(`[qa-scope] WARNING the record of ${featureCode} could not be read: ${error.message}`);
      feature = null;
      damaged = true;
    }
    const review = remote || fromPhone(req) ? { compared: null, files: [] } : handedIn(readReviews, root, featureCode, req.workspace.id);
    // The feature folders know nothing of a feature that lives in the enrolled roadmap. Its record names no changed
    // files unless a build wrote them, so the scope is then unknown, not empty and not "no such feature".
    let known = false;
    if (!feature?.filesChanged?.length) {
      const record = roadmap.byCode.get(featureCode);
      if (record?.filesChanged?.length) feature = record;
      else if (record && roadmap.enrolled) known = true;
      else if (!feature && !review.compared && roadmap.fault) {
        return res.json({ found: false, unavailable: true, featureCode, error: roadmap.fault });
      }
    }
    const filesChanged = [...new Set([...review.files, ...(feature?.filesChanged ?? [])])];
    if (damaged && !filesChanged.length) {
      return res.json({ found: true, unavailable: true, featureCode, error: 'The record of this feature could not be read. The terminal where Compose runs shows the reason.' });
    }
    if (review.unread && (feature || known) && !filesChanged.length) {
      return res.json({ found: true, unavailable: true, featureCode, error: 'The review and landing records could not be read. The terminal where Compose runs shows the reason.' });
    }
    if (!filesChanged.length && review.compared?.some((row) => row.files === null)) {
      return res.json({ found: true, unavailable: true, featureCode, compared: review.compared, error: 'Git does not confirm the commits that were handed in, so the changed files are unknown.' });
    }
    if (known && !review.compared) {
      return res.json({ found: true, unavailable: true, featureCode, error: 'The roadmap knows this feature, but not which files it changed.' });
    }
    if (!feature && !review.compared) {
      return res.json({ found: false, featureCode });
    }

    const { compared } = review;
    if (filesChanged.length === 0) {
      // Mirror the CLI's empty-diff guidance (bin/compose.js:2716-2719).
      return res.json({
        found: true,
        featureCode,
        filesChanged: [],
        framework: 'unknown',
        docsOnly: false,
        affected: [],
        adjacent: [],
        unmappedFiles: [],
        emptyDiff: true,
        compared,
      });
    }

    // Compare only against routes declared in the same project's mapping file.
    let result, classified;
    try {
      result = mapFilesToRoutes(filesChanged, { cwd: root });
      classified = classifyRoutes(result.affectedRoutes, result.knownRoutes ?? []);
    } catch (e) {
      return res.json({ found: true, featureCode, error: e?.message || 'qa-scope failed' });
    }

    res.json({
      found: true,
      featureCode,
      filesChanged,
      framework: result.framework,
      docsOnly: result.docsOnly,
      affected: classified.affected,
      adjacent: classified.adjacent,
      adjacentChecked: Boolean(result.knownRoutes?.length && result.affectedRoutes.length),
      unmappedFiles: result.unmappedFiles,
      emptyDiff: false,
      compared,
    });
  });
}
