/** What stands between a good end of a run and its commit: the typed-tool rule and the judgment canon. A later save passes the same two. */
import { join, relative } from 'node:path';
import { loadFeaturesDir, resolveFeaturesPath, resolveRoadmapPath } from '../project-paths.js';

/** `run` = { code, buildId, since, featuresDir }. Without a build id there are no events to compare with. */
export async function checkShip({ project, copy, files, run }) {
  if (run?.buildId) await checkTools(project, files, run);
  const { verifyJudgmentCanon } = await import('../judgment-verify.js');
  for (const root of new Set([project, copy])) {
    const verification = await verifyJudgmentCanon(root);
    if (!verification.ok) throw judgmentCanonDriftError(verification);
  }
}

// 1. COMP-MCP-MIGRATION-1: every changed guarded path (ROADMAP.md, CHANGELOG.md, feature.json) needs an event of a typed tool with
// the id of this build. Mode 'block' refuses, mode 'log' tells and goes on.
async function checkTools(project, files, { code, buildId, since, featuresDir }) {
  try {
    const { readEnforcementMode, scanGuarded, enforcementError } = await import('../mcp-enforcement.js');
    const mode = readEnforcementMode(join(project, '.compose', 'data'));
    if (mode === 'off') return;
    // COMP-PATHS-EXTERNAL: a relocated roadmap or features folder is out of reach of this check. Say so instead of passing in silence.
    for (const [label, path] of [['paths.roadmap', resolveRoadmapPath(project)], ['paths.features', resolveFeaturesPath(project)]]) {
      if (relative(project, path).startsWith('..')) {
        console.warn(`[ship] MCP enforcement (${mode}) does NOT cover external ${label} (${path}) — edits there are unguarded in v1.`);
      }
    }
    const { readEvents } = await import('../feature-events.js');
    const { violations } = scanGuarded({ dirtyFiles: files, featuresDir: featuresDir ?? loadFeaturesDir(project), buildId, events: readEvents(project, { since }) });
    if (!violations.length) return;
    await tellViolations({ mode, code, buildId, violations });
    if (mode === 'block') throw enforcementError(violations);
  } catch (error) {
    if (error?.code === 'MCP_ENFORCEMENT_VIOLATION') throw error;
    console.warn('[ship] MCP enforcement scan errored (proceeding): ' + error.message);
  }
}

async function tellViolations({ mode, code, buildId, violations }) {
  try {
    const { emitDecisionEvent } = await import('../../server/decision-event-emit.js');
    emitDecisionEvent(() => {}, { type: 'mcp_enforcement_violation', featureCode: code, build_id: buildId, mode, violations, timestamp: new Date().toISOString() });
  } catch { /* the line below says the same */ }
  console.warn(`[ship] MCP enforcement (${mode}): ${violations.length} guarded path(s) without typed-tool events:` + violations.map(v => `\n  - ${v.path}`).join(''));
}

// 2. The judgment canon

export function judgmentCanonDriftError({ treeDrift, projectionDrift, recordDrift }) {
  // R1: records are covered by drift detection, not claimed as enforced.
  const sections = [['Tree drift', treeDrift], ['Projection drift', projectionDrift], ['Record drift detection', recordDrift]]
    .filter(([, drift]) => drift.length > 0)
    .map(([label, drift]) => label + ':\n' + drift.map(item => (typeof item === 'string' ? '  - ' + item : `  - ${item.path} [${item.kind}]`)).join('\n'));
  return Object.assign(new Error('Judgment canon drift detected; refusing to commit.\n' + sections.join('\n')),
    { code: 'JUDGMENT_CANON_DRIFT', treeDrift, projectionDrift, recordDrift });
}
