/**
 * roadmap-convert.js — dry-run conversion report for a section-style ROADMAP.md
 * (COMP-ROADMAP-BLOCKS-1). Parses with roadmap-sections.js; writes nothing to
 * the roadmap or any feature folder. The CLI writes the JSON + report files.
 */
import { readFileSync } from 'node:fs';
import { parseRoadmapSections, headingShape } from './roadmap-sections.js';

const count = (xs, key) => xs.reduce((m, x) => ((m[key(x)] = (m[key(x)] || 0) + 1), m), {});
const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function convertDryRun(roadmapPath) {
  const text = readFileSync(roadmapPath, 'utf-8');
  const warnings = [];
  const { entries, rejects, groups } = parseRoadmapSections(text, { warn: (m) => warnings.push(m) });
  const byStatus = count(entries, (e) => e.status);
  const byReason = count(rejects, (r) => r.reason);
  const dups = rejects.filter((r) => r.reason === 'duplicate-id');
  const notId = rejects.filter((r) => r.reason === 'heading-not-id');
  const shapes = Object.entries(count(rejects, (r) => headingShape(r.heading)))
    .sort((a, b) => b[1] - a[1]).slice(0, 10);
  const json = { source: roadmapPath, parsed: entries.length, rejected: rejects.length, byStatus, byReason, groups, entries, rejects };
  const L = [];
  L.push(`# Roadmap section-parse dry run`, '', `Source: ${roadmapPath}`, 'No roadmap file and no feature folder was changed.', '',
    `Parsed: ${entries.length}  Rejected: ${rejects.length}`, '', '## Parsed by status', '');
  for (const [k, v] of Object.entries(byStatus).sort((a, b) => b[1] - a[1])) L.push(`- ${k}: ${v}`);
  L.push('', '## Rejected by reason', '');
  for (const [k, v] of Object.entries(byReason).sort((a, b) => b[1] - a[1])) L.push(`- ${k}: ${v}`);
  if (warnings.length) L.push('', '## Warnings', '', ...warnings.map((w) => `- ${w}`));
  L.push('', '## Rejects (line, heading, reason)', '', '| line | heading | reason |', '|---|---|---|');
  for (const r of rejects) L.push(`| ${r.line} | ${esc(r.heading.slice(0, 90))} | ${r.reason}${r.detail ? ` (${esc(r.detail)})` : ''} |`);
  L.push('', '## Duplicate ids', '');
  L.push(...(dups.length ? dups.map((d) => `- line ${d.line}: ${d.heading.split(/\s/)[0]} (${d.detail})`) : ['none']));
  L.push('', '## Entries with no id-shaped heading (a Status line, but the heading is not a strict id)', '');
  L.push(...(notId.length ? notId.map((d) => `- line ${d.line}: ${esc(d.heading.slice(0, 90))}`) : ['none']));
  L.push('', '## 10 most common shapes that did not fit', '', '| count | shape |', '|---|---|');
  for (const [s, n] of shapes) L.push(`| ${n} | \`${esc(s)}\` |`);
  return { json, report: L.join('\n') + '\n', warnings };
}
