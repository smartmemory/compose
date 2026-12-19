// All queue consumers enumerate the same physical sources. Extra lanes are additive.
import { basename, join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { laneRows } from './process-metrics.js';

export function queueSources(queuesDir, names, extra = []) {
  const files = names.map((n) => [n.slice(0, -'-units.json'.length), join(queuesDir, n), 'queues/' + n]);
  for (const [index, [lane, path]] of extra.entries()) {
    if (!files.some(([l, p]) => l === lane && resolve(p) === resolve(path)))
      files.push([lane, path, 'extra ' + (index + 1) + '/' + basename(path)]);
  }
  return files;
}

// Index and Process expose one coverage record per lane. Keep readable evidence
// on partial reads and qualify all totals that may contain overlapping observations.
export async function laneEvidence(files) {
  const lanes = new Map();
  for (const [lane, path, source] of files) {
    if (!lanes.has(lane)) lanes.set(lane, { rows: [], origins: [], skipped: 0, warnings: [], failures: [], sources: [], read: 0 });
    const group = lanes.get(lane);
    group.sources.push(source);
    let doc;
    try {
      doc = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      group.failures.push(lane + ': ' + (error.code === 'ENOENT' ? 'stamp file not found' : 'not JSON'));
      continue;
    }
    const { rows, error, skipped } = laneRows(doc);
    if (error) {
      group.failures.push(lane + ': ' + error);
      continue;
    }
    group.read++;
    group.skipped += skipped;
    for (const row of rows) {
      group.rows.push(row);
      group.origins.push(source);
    }
  }
  for (const group of lanes.values()) {
    if (!group.read) group.error = group.failures.join('; ');
    else group.warnings.push(...group.failures);
    if (group.sources.length > 1)
      group.warnings.push(
        'Multiple sources. Counts are observations and may repeat units: ' + group.sources.join(', '),
      );
  }
  return lanes;
}
