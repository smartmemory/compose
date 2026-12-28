/** The health score of a run, from what the run has seen. One place, for the end of a build and for a build that could not be saved. */
import { computeCompositeScore } from './health-score.js';
import { settingOrStrict } from './project-rules.js';

/**
 * `signals` is completed in place. `check` throws when the run was stopped meanwhile. `settings` = what was read at the start:
 * when the file broke since, the limit of that reading still holds.
 */
export async function measureHealth({ signals, violations = [], featureDir, dataDir, settings, check = () => {} }) {
  check();
  if (violations.length) signals.runtime_errors = violations;
  else signals.runtime_errors ??= [];
  // An artifact is stale when what it was derived from is newer (COMP-PROV-LINEAGE). It reads times, no marker is needed.
  try {
    const { findStaleArtifacts } = await import('./lineage.js');
    check();
    signals.doc_freshness = findStaleArtifacts(featureDir);
  } catch { /* the check of the documents is optional: the score leaves it out and says so in `missing` */ }
  check();
  const health = settingOrStrict(dataDir, saved => saved.health ?? {}, settings ?? {});
  const limit = typeof health.gate_threshold === 'number' ? health.gate_threshold : null;
  return { ...computeCompositeScore(signals, health.weights ?? {}), limit };
}
