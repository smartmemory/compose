/**
 * runsMemory.js: search, filter and open run of the Stratum room, kept for this browser tab and per project, so a reload shows the
 * same runs again (COMP-V2-ACCEPTANCE-FIXES-1, report-q). A damaged or missing entry reads as nothing kept.
 */
const keyOf = (project) => 'compose:stratum-runs:' + (project ?? '');
const text = (v) => (typeof v === 'string' && v ? v : null);

export function readRuns(project) {
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(keyOf(project))); } catch { /* nothing usable was kept */ }
  const id = text(kept?.run?.id);
  return { filter: text(kept?.filter), query: text(kept?.query) ?? '', run: { id, stepId: id ? text(kept.run.stepId) : null, against: id ? text(kept.run.against) : null } };
}

export function keepRuns(project, { filter, query, run }) {
  try { sessionStorage.setItem(keyOf(project), JSON.stringify({ filter, query, run })); } catch { /* no storage: lasts until a reload */ }
}
