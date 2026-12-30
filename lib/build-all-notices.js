// A hold in the roadmap alone can be lost on a later regeneration. Report
// what remains at the end without changing the list that was confirmed.
import { buildMark, readBuildPlaces } from './build-all-holds.js';
import { isFeatureCode } from './feature-code.js';
import { readFeature } from './feature-json.js';
import { _internals } from './feature-writer.js';
import { readDocument } from './key-files.js';
import { resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';

/** Re-read the marks, not an earlier snapshot that a status command may have superseded. */
export function fileHoldNotes(cwd, path, selection) {
  if (!selection) return {}; // Enrolled projects do not use a generated list.
  const notes = new Map();
  try {
    const before = new Map(selection);
    const { places } = readBuildPlaces(readDocument(path ?? resolveRoadmapPath(cwd)));
    const dir = resolveFeaturesPath(cwd);
    for (const [code, place] of places) {
      if (!place.marks || !isFeatureCode(code)) continue;
      const mark = buildMark(place, Boolean(before.get(code)?.oldSection), before.get(code));
      if (!mark) continue;
      const record = readFeature(cwd, code, dir);
      if (!record || record.status === mark.status) continue;
      const text = notice(code, mark, record.status);
      notes.set(code, text);
      console.log(`  ${code} (roadmap file only): ${text}`);
    }
  } catch {
    // A late read failure cannot change the outcome of a completed build.
    console.warn('[build-all] Could not check file-only holds. Review the roadmap before regenerating it.');
  }
  return notes.size ? { fileHolds: Object.fromEntries(notes) } : {};
}

/** Recommend only a hold the ordinary status writer accepts for this record. */
function notice(code, { where, status }, current) {
  const allowed = _internals.TRANSITIONS[current] ?? [];
  const action = ['PARKED', 'BLOCKED'].includes(status) && allowed.includes(status) ? status
    : status === 'BLOCKED' && allowed.includes('PARKED') ? 'PARKED' : null;
  const why = `${status} in the ${where}.`;
  if (!action) return why + ' Review the feature record before regenerating the file.';
  const label = action === status ? 'Save this hold' : 'Park the feature instead';
  return `${why} ${label} with compose roadmap set-status ${code} ${action}`;
}
