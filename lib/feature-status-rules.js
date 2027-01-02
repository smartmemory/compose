/**
 * The status comparisons of the feature validator. After enrollment the roadmap record decides and
 * feature.json is the earlier copy, so each check asks here which of the two it compares.
 */
import { featureStatusToVisionStatus } from './status-projection.js';
import { effectiveFeatureStatus } from './status-source.js';
import { ROADMAP_UNREADABLE, sharedName } from './roadmap-reader/enrolled-feature.js';

const upper = (status) => (status ? String(status).toUpperCase() : null);

/** The status of the code's roadmap record, or null when it has none. */
export const recordStatus = (ctx, code) => upper(ctx.enrolled?.byCode.get(code)?.status);

/** The item's own status and what it was read from: the record, else feature.json. */
export function ownStatus(ctx, code, fileStatus) {
  const record = recordStatus(ctx, code);
  return record ? { status: record, source: 'roadmap record' } : { status: upper(fileStatus), source: 'feature.json' };
}

/**
 * The status `xref push` sends for an item, and so the one the drift check expects: the roadmap
 * record, else what feature.json and the roadmap text give. `unknown` says why no status can be told;
 * the older copy is then not sent in its place.
 * @param {ReturnType<import('./roadmap-reader/enrolled-feature.js').enrolledFeatures>} enrolled
 * @returns {{status: string|null, unknown?: string}}
 */
export function pushedStatus(cwd, enrolled, code, fileStatus) {
  const record = recordStatus({ enrolled }, code);
  if (record) return { status: record };
  if (enrolled.shared.has(code)) return { status: null, unknown: sharedName(code, enrolled.shared.get(code)) };
  if (enrolled.fault) return { status: null, unknown: enrolled.fault };
  return { status: effectiveFeatureStatus(cwd, code, fileStatus) || null };
}

// Compare at the roadmap level of detail. Tracker-to-tracker comparisons keep PARTIAL distinct.
// The board has its own ready and review substates. This is the canonical write-side mapping
// (COMP-MCP-VALIDATE-3), so what a projection writes is what the comparison accepts. Vision-native
// statuses with no feature-vocab key (ready/review) fall back to themselves.
export function projectToVisionStatus(status) {
  if (!status) return status;
  const lower = featureStatusToVisionStatus(status);
  return lower ? lower.toUpperCase() : status;
}

// Error when both sources are post-PLANNED (real drift in active or shipped work). Warning when one
// side is PLANNED (commonly stale vision-state for shipped features, migration debt).
const severityOf = (a, b) => (a === 'PLANNED' || b === 'PLANNED' ? 'warning' : 'error');

/**
 * ROADMAP row, own status and vision state against each other. `vVis` is the vision status in the
 * vision vocabulary. Both sides are projected before comparing, so PARTIAL does not false-fire
 * against a vision item that can only say in_progress.
 */
export function statusMismatches({ roadmap, own, vision, vVis }) {
  const found = [];
  const add = (a, b, kind, detail) => found.push({ severity: severityOf(a, b), kind, detail });
  const rVis = projectToVisionStatus(roadmap);
  const oVis = projectToVisionStatus(own.status);
  if (roadmap && own.status && roadmap !== own.status) {
    add(roadmap, own.status, 'STATUS_MISMATCH_ROADMAP_VS_FEATUREJSON', `ROADMAP says ${roadmap}, ${own.source} says ${own.status}`);
  }
  if (roadmap && vision && rVis !== vVis) {
    add(rVis, vVis, 'STATUS_MISMATCH_ROADMAP_VS_VISION_STATE', `ROADMAP says ${roadmap}, vision-state says ${vision}`);
  }
  if (own.status && vision && oVis !== vVis) {
    add(oVis, vVis, 'STATUS_MISMATCH_FEATUREJSON_VS_VISION_STATE', `${own.source} says ${own.status}, vision-state says ${vision}`);
  }
  return found;
}

/** What a folder with killed.md says about one source's status. null = the status is terminal. */
export function killedStatusFinding({ src, val }, terminal) {
  if (terminal.has(val)) return null;
  // Finished work with killed.md is a record of which part of the scope was dropped.
  if (val === 'COMPLETE') return { severity: 'info', detail: `${src} status: complete, with part of its scope killed (killed.md)` };
  return { severity: 'error', detail: `${src} status is ${val} but killed.md is present; expected KILLED or SUPERSEDED` };
}
