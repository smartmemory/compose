/**
 * The two per-folder document rules of the feature validator: EMPTY_FEATURE_FOLDER and
 * MISSING_DESIGN_ARTIFACT. Each returns { severity, detail } or null.
 */
import { artifactsOf, phaseOrderOf, resolveMode } from './lifecycle-modes.js';

const ACTIVE = new Set(['IN_PROGRESS', 'PARTIAL', 'BLOCKED']);
// Not started, or closed without being built: the record is all the folder is expected to hold.
const NOTHING_TO_HOLD = new Set(['PLANNED', 'PARKED', 'SUPERSEDED', 'KILLED']);
const ARTIFACTS = ['design.md', 'plan.md', 'blueprint.md', 'prd.md', 'architecture.md', 'report.md'];
// Documents that describe work (the list lib/build-work/runtime.js hands a build, and the report).
const WORK_DOCS = [...ARTIFACTS, 'brief.md', 'description.md', 'requirements.md', 'spec.md'];
const GRACE_MS = 24 * 60 * 60 * 1000;

export function emptyFolderFinding({ folder, status, level }) {
  if (folder.hasKilled || ARTIFACTS.some((f) => folder.files.has(f))) return null;
  // A folder touched in the last 24h is still being filled.
  if (Date.now() - folder.mtime <= GRACE_MS) return null;
  // A planned record holds feature.json (plus notes.md when the converter made the folder): not empty.
  if (folder.hasFeatureJson && NOTHING_TO_HOLD.has(status)) return null;
  // Finished work (MISSING_DESIGN_ARTIFACT already warns) and single tasks: say it, do not warn.
  if (folder.hasFeatureJson && (status === 'COMPLETE' || level === 'task')) {
    return { severity: 'info', detail: 'Feature folder holds its record but no work document' };
  }
  return {
    severity: 'warning',
    detail: 'Feature folder has no canonical artifacts (design/plan/blueprint/prd/architecture/report)',
  };
}

// Compose's lifecycle asks for design.md to leave explore_design (edgeEvidence in lifecycle-modes.js).
function lifecyclePastDesign(lifecycle) {
  const order = phaseOrderOf(lifecycle?.mode);
  return order.indexOf(lifecycle?.currentPhase) > order.indexOf('explore_design');
}

function activeDesignFinding({ folder, status, level, lifecycle, fromRoadmapText }) {
  // The bug-fix lifecycle has no design phase.
  if (resolveMode(lifecycle?.mode) === 'fix' && !artifactsOf('fix').includes('design.md')) return null;
  const missing = `Feature is ${status} (active work) but design.md is missing`;
  if (lifecyclePastDesign(lifecycle)) return { severity: 'error', detail: missing };
  // A task is one unit of work (contracts/roadmap-record.schema.json); it is not held to a design.
  if (level === 'task') {
    return { severity: 'info', detail: `Task is ${status} without design.md` };
  }
  // A record the converter made from roadmap text never went through the lifecycle. With its work
  // written down in another document, the gap is worth a warning, not an error.
  const written = fromRoadmapText && WORK_DOCS.find((f) => folder.files.has(f));
  if (written) {
    return { severity: 'warning', detail: `Feature is ${status} with ${written} but no design.md` };
  }
  return { severity: 'error', detail: missing };
}

export function designFinding({ folder, status, level, lifecycle, fromRoadmapText }) {
  if (!status || folder.files.has('design.md')) return null;
  if (ACTIVE.has(status)) return activeDesignFinding({ folder, status, level, lifecycle, fromRoadmapText });
  if (status === 'COMPLETE') {
    return {
      severity: 'warning',
      detail: 'Feature is COMPLETE but design.md is missing (legacy migration debt; current writers do not enforce this retroactively)',
    };
  }
  return null;
}
