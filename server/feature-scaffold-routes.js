/**
 * feature-scaffold-routes.js — POST /api/features/scaffold.
 *
 * Cockpit equivalent of `compose feature <CODE>`: scaffolds docs/features/<CODE>/
 * (feature.json + seed design.md) and the ROADMAP.md row. Reuses the typed writer
 * addRoadmapEntry (lib/feature-writer.js) — never reimplements scaffolding and
 * never echoes the regenerated roadmap back (the lib return is already compact).
 *
 * Sensitive (mutating). attachFeatureScaffoldRoutes(app, deps?) — deps is for tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { requireSensitiveOrPaired as requireSensitiveToken } from './security.js';
import { addRoadmapEntry as defaultAddRoadmapEntry } from '../lib/feature-writer.js';
import { checkOrInsert } from '../lib/idempotency.js';
import { isFeatureCode } from '../lib/feature-code.js';
import { requestKey, sameRequest } from './request-key.js';
import { getTargetRoot as defaultGetProjectRoot } from './project-root.js';
import { resolveFeaturesPathFromConfig, relForDisplay } from '../lib/project-paths.js';
import { localDay } from '../lib/local-day.js';
import { createFaultWords, DESIGN_MISSING } from '../lib/feature-fault-words.js';
import { replaceFile } from '../lib/replace-file.js';

const DEFAULT_PHASE = 'Backlog';

export function attachFeatureScaffoldRoutes(app, deps = {}) {
  const addRoadmapEntry = deps.addRoadmapEntry || defaultAddRoadmapEntry;
  const getProjectRoot = deps.getProjectRoot || defaultGetProjectRoot;

  /** Write the feature and its roadmap row, and answer what was written. */
  async function scaffold(projectRoot, { code, description, phase }) {
    // 1. feature.json + ROADMAP.md row (compact return — no roadmap echo).
    const result = await addRoadmapEntry(projectRoot, { code, description, phase });

    // 2. Seed design.md stub (addRoadmapEntry does not write it). Idempotent.
    //    Resolve the ABSOLUTE features dir (may be relocated) — mirror ideabox.
    let featurePath = null, warning;
    try {
      const composeJsonPath = path.join(projectRoot, '.compose', 'compose.json');
      let cfg = {};
      if (fs.existsSync(composeJsonPath)) {
        try { cfg = JSON.parse(fs.readFileSync(composeJsonPath, 'utf-8')); } catch { /* default cfg */ }
      }
      const featuresBase = resolveFeaturesPathFromConfig(projectRoot, cfg);
      const featureDir = path.join(featuresBase, code);
      const designPath = path.join(featureDir, 'design.md');
      if (!fs.existsSync(designPath)) {
        const today = localDay();
        fs.mkdirSync(featureDir, { recursive: true });
        replaceFile(designPath,
          `# ${code}: ${description}\n\n**Status:** PLANNED\n**Created:** ${today}\n\n---\n\n## Intent\n\n${description}\n\n---\n\n## Notes\n\n_Seed design doc created by the New Feature dialog. \`compose build\` will expand it._\n`, { flush: true });
      }
      featurePath = relForDisplay(projectRoot, featureDir);
    } catch (err) {
      // feature.json and the roadmap row are written, so the feature stands. The answer says what is missing.
      console.warn('[features] the first design document was not written:', err.message);
      warning = DESIGN_MISSING;
    }

    // COMPACT result — never the full roadmap (memory: MCP add_roadmap_entry echo
    // blows the token cap; the lib return is small, keep it small here too).
    return {
      ok: true,
      code: result.code,
      phase: result.phase,
      position: result.position,
      roadmap_path: result.roadmap_path,
      featurePath,
      ...(warning && { warning }),
    };
  }

  app.post('/api/features/scaffold', requireSensitiveToken, async (req, res) => {
    const body = req.body || {};
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const phase = (typeof body.phase === 'string' && body.phase.trim())
      || (typeof body.group === 'string' && body.group.trim())
      || DEFAULT_PHASE;

    if (!isFeatureCode(code)) {
      return res.status(400).json({ error: 'Invalid feature code (e.g. COMP-FOO-1)' });
    }
    if (!description) {
      return res.status(400).json({ error: 'description is required' });
    }

    const projectRoot = getProjectRoot();
    try {
      const request = requestKey(req);
      if (!request) return res.json(await scaffold(projectRoot, { code, description, phase }));
      const { result } = await checkOrInsert(projectRoot, `scaffold:${request.key}`, async () =>
        ({ digest: request.digest, answer: await scaffold(projectRoot, { code, description, phase }) }));
      sameRequest(result, request);
      return res.json(result.answer);
    } catch (err) {
      const detail = err && err.message ? err.message : String(err);
      if (err?.status) return res.status(err.status).json({ error: detail });
      return res.status(err?.code === 'FEATURE_EXISTS' ? 409 : 400).json({ error: createFaultWords(err), detail });
    }
  });
}
