// Rehearse in a fresh local tree only. There is intentionally no destination or apply flag.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { rehearse } from '../lib/roadmap-rehearsal.js';
import { projectRoadmap, exportRelationships } from '../lib/roadmap-reader/relationships.js';

const [root, file, ...extra] = process.argv.slice(2);
if (!root || extra.length) throw new Error('Usage: roadmap-rehearsal.mjs PROJECT_ROOT [DECISIONS.json]');
const decisions = file ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
const load = () => capture(resolve(root)).data;
const simulation = rehearse(load(), decisions);
const temp = mkdtempSync(join(tmpdir(), 'compose-roadmap-rehearsal-'));
try {
  for (const item of simulation.plan.items) {
    const path = join(temp, 'docs/features', item.code);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'feature.json'), JSON.stringify(item), { flag: 'wx' });
  }
  const read = () => exportRelationships(projectRoadmap(capture(temp).data));
  const first = read(),
    second = read();
  if (first.revision !== second.revision) throw new Error('Unstable destination read');
  const rows = new Map(first.items.map((row) => [row.id, row]));
  if (rows.size !== simulation.plan.items.length) throw new Error('Destination lost records');
  for (const item of simulation.plan.items) {
    const row = rows.get(item.code);
    if (
      !row ||
      row.status !== item.status ||
      row.title !== item.description ||
      row.itemLevel !== item.level ||
      row.itemParent !== item.parent ||
      !isDeepStrictEqual(row.aliases, item.aliases)
    )
      throw new Error('Readback failed for ' + item.code);
  }
  const expected = simulation.plan.items.flatMap((i) => i.links.map((l) => l.to_code + '>' + i.code)).sort();
  const actual = first.dependencies.map((e) => e.from + '>' + e.to).sort();
  if (!isDeepStrictEqual(expected, actual) || first.unresolved.length || first.review.length)
    throw new Error('Destination edge mismatch');
  if (load().revision !== simulation.sourceRevision) throw new Error('Source changed during rehearsal');
  console.log(
    JSON.stringify(
      { ...simulation, verified: { records: rows.size, links: actual.length, stable: true, applied: false } },
      null,
      2,
    ),
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
