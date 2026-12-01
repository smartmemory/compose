#!/usr/bin/env node
/**
 * roadmap-idea-clusters-build.mjs — build the cluster-to-block table the roadmap screen reads for its idea counts
 * (COMP-ROADMAP-SCREEN-TWO-WAYS-1). Input: the "Ideabox clusters" markdown table of an ops report
 * (OPS-WORK-MAP-BACKFILL-1). Output: idea-clusters.json beside the records file.
 * Rows whose block is not one block id ("mixed", "none") are kept under `skipped`, never counted to a block.
 *
 * Usage: node scripts/roadmap-idea-clusters-build.mjs <report.md> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , src, out] = process.argv;
if (!src || !out) { console.error('usage: roadmap-idea-clusters-build.mjs <report.md> <out.json>'); process.exit(2); }
const text = readFileSync(src, 'utf8');
const start = text.indexOf('## Ideabox clusters');
if (start < 0) { console.error('no "## Ideabox clusters" section'); process.exit(1); }
const section = text.slice(start).split(/\n## /)[0];
const BLOCK_RE = /^[0-9A-Z]{1,3}$/;
const clusters = [], skipped = [];
for (const line of section.split('\n')) {
  if (!/^\| ([0-9]+|-) \|/.test(line)) continue;
  const c = line.split('|').slice(1, -1).map((s) => s.trim());
  const [ln, cluster, ideas, nw, promoted, killed, other, block] = c;
  const row = { line: ln === '-' ? null : Number(ln), cluster, ideas: Number(ideas), new: Number(nw),
    promoted: Number(promoted), killed: Number(killed), other: Number(other), block };
  (BLOCK_RE.test(block) ? clusters : skipped).push(row);
}
const doc = {
  _method: 'COMP-ROADMAP-SCREEN-TWO-WAYS-1: built by scripts/roadmap-idea-clusters-build.mjs from the "Ideabox clusters" table of the named report. One row per ideabox cluster with the block its ideas would become features in. Rows whose block is "mixed" or "none" are in `skipped`. Default by roadmap-screen-two-ways-opus, not owner-set.',
  source: { report: 'smart-memory-ops/units/OPS-WORK-MAP-BACKFILL-1/report.md', ideabox: 'smart-memory-docs/docs/product/ideabox.md' },
  clusters, skipped,
};
writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
console.log(`clusters ${clusters.length} skipped ${skipped.length} -> ${out}`);
