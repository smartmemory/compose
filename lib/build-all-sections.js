// A generated table can sit inside the last feature section of a phase.
// Use the renderer’s phase and table readers, including their rules for
// fences and preserved sections. Never discard a person's own table or notes.
import { cutPhases } from './roadmap-preservers.js';
import { firstFeatureTable, codeOf, ownCells } from './roadmap-tables.js';
import { entryEnd } from './roadmap-entry-read.js';
import { headingFeature, PHASE_HEADING_TEXT_RE, splitPhaseHeading, statusOverride } from './roadmap-heading.js';
import { syncSectionStatus } from './roadmap-narrative-read.js';

export function buildSections(text, registered) {
  const { lines, open, phases } = cutPhases(text);
  const kept = [...lines];
  for (const { start, end, kept: [block] } of phases) {
    const table = firstFeatureTable(lines.slice(start, end), open.slice(start, end), registered);
    // The renderer inserts its first table just before this marker, adding
    // one separator on each side unless a leading blank already exists.
    // Extra spacing, notes, example markers and the block itself stay bound.
    if (block && !table) omitSeparator(kept, block.start);
    if (!table) continue;
    const { columns } = table;
    const notes = [];
    for (const { line, cells } of table.rows) {
      const code = codeOf(cells[columns.codeCol]);
      if (!registered.has(code)) notes.push(line);
      else {
        const own = ownCells(cells, columns);
        if (own.length) notes.push(JSON.stringify([code, own]));
      }
    }
    kept.fill(null, start + table.start, start + table.end);
    if (notes.length) kept[start + table.start] = notes.join('\n');
    else if (block?.start === start + table.end + 1 && omitSeparator(kept, block.start)) {
      omitSeparator(kept, start + table.start);
    }
  }
  return start => kept.slice(start, entryEnd(lines, start)).filter(line => line !== null)
    .join('\n').trimEnd().replace(/\n---$/, '').trimEnd();
}

function omitSeparator(lines, index) {
  if (!/^\r?$/.test(lines[index - 1])) return false;
  lines[index - 1] = null;
  return true;
}

// Only changes the renderer itself would make to this exact section.
export function renderedSection(entry, record) {
  if (!entry) return entry;
  const heading = entry.split('\n', 1)[0].match(PHASE_HEADING_TEXT_RE);
  if (heading) {
    const { title, status } = splitPhaseHeading(heading[1]);
    if (status && headingFeature(title) === record.code) {
      const at = heading[0].lastIndexOf(status);
      entry = entry.slice(0, at) + statusOverride(status, record.status) + entry.slice(at + status.length);
    } else if (!status && title === record.phase) {
      // A feature that is also its own phase gets a status on first render.
      entry = '## ' + title + ' — ' + record.status + entry.slice(heading[0].length);
    }
  }
  return record.source === 'roadmap-narrative'
    ? syncSectionStatus(entry, new Map([[record.code, record.status]])) : entry;
}
