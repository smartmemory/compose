// Read only. Supply an enrolled project and optionally a queue file.
// Queue IDs are compared literally. Never infer ownership from a lane or a feature prefix.
import { realpathSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { projectRoadmap } from '../lib/roadmap-reader/relationships.js';
import { executionLinks } from '../lib/roadmap-dispatch.js';
import { declaredLink } from '../lib/unit-index.js';
import { laneRows } from '../lib/process-metrics.js';

export function checkAssignments(data, queue) {
  if (!data.enrollment) throw Error('Select an enrolled workspace.');
  const links = executionLinks(data);
  const expected = new Map();
  for (const a of data.execution?.assignments ?? []) {
    if (!a.work) continue;
    if (!expected.has(a.work)) expected.set(a.work,new Set());
    expected.get(a.work).add(a.project + ':' + a.code);
  }
  if (links.byWork.size !== expected.size || [...expected].some(([unit,owners]) =>
    owners.size !== links.byWork.get(unit)?.size ||
    [...owners].some(id => !links.byWork.get(unit).has(id) || !links.byFeature.get(id)?.has(unit))))
    throw Error('The execution view and current assignments disagree.');
  const summary = {
    assignedUnits:expected.size,
    sharedAssignments:[...expected.values()].filter(ids => ids.size > 1).length,
    importRows:data.tasks.length,
    heldAtImport:data.tasks.filter(t => t.decision !== 'verified').length,
  };
  if (queue === undefined) return summary;
  const {rows,skipped,error} = laneRows(queue);
  if (error) throw Error('Expected a unit queue.');
  const seen = new Set();
  const counts = {rows:rows.length, skipped, duplicateIds:0, missingIds:0, noFeature:0, explicit:0,
    assigned:0, matched:0, unmatchedDeclaration:0, assignmentToReview:0};
  for (const row of rows) {
    const declaration = declaredLink(row);
    const target = declaration.roadmapId || declaration.features?.length;
    if (target) counts.explicit++;
    else counts.noFeature++;
    if (typeof row.id !== 'string' || !row.id.trim()) { counts.missingIds++; continue; }
    if (seen.has(row.id)) counts.duplicateIds++;
    seen.add(row.id);
    const owners = expected.get(row.id);
    if (!owners) {
      if (target) counts.unmatchedDeclaration++;
      continue;
    }
    counts.assigned++;
    const declared = target && executionLinks({features:data.features}, {}, [{id:row.id,...declaration}]).byWork.get(row.id);
    if (declared?.size === 1 && owners.size === 1 && owners.has([...declared][0])) counts.matched++;
    else counts.assignmentToReview++;
  }
  return { ...summary, queue:counts };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , workspace, file] = process.argv;
  if (!workspace || process.argv.length > 4) throw Error('Expected a workspace path and optional queue file');
  const data = projectRoadmap(capture(realpathSync(workspace), {readOnly:true}).data);
  const queue = file === undefined ? undefined : JSON.parse(readFileSync(file, 'utf8'));
  console.log(JSON.stringify(checkAssignments(data,queue)));
}
