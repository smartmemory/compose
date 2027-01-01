// A written entry is already a place for a record. Keep it there. Entries
// created by 'roadmap file' deliberately have a generated summary row too.
import { changesHold } from './build-all-holds.js';
import { cutPhases } from './roadmap-preservers.js';
import { readNarrativeRoadmap, STATUS_LINE_RE, statusWord, swapListStatusWord, swapStatusWord } from './roadmap-narrative-read.js';
import { parseRoadmap, detectColumnLayout, splitRoadmapCells } from './roadmap-parser.js';

export const hasWrittenPlace = (record, entries) => !record.items?.length &&
  record.source !== 'roadmap-narrative' && entries.has(record.code);

/** The same section and list grammar as the narrative reader. Suppress examples
 * and preserved blocks before matching headings or locating status words. */
export function writtenEntries(text) {
  const entries = new Map();
  if (!text.includes('**Status') && !text.includes('`')) return entries;
  const { lines, open } = cutPhases(text.replaceAll('\r\n', '\n'));
  const visible = lines.map((line, i) => open[i] ? line : '');
  const read = readNarrativeRoadmap(visible.join('\n'), { trailingStatusOnly: true });
  const keep = (entry, index, form) => {
    const { code, status, statusAlias } = entry;
    if (!entries.has(code)) entries.set(code, []);
    entries.get(code).push({ status, word: statusAlias ?? status, index, form });
  };
  for (const section of read.sections) {
    if (!section.status) continue;
    let found = false;
    for (let i = section.line; i < section.endLine; i++) {
      const match = visible[i].match(STATUS_LINE_RE);
      if (!match) continue;
      const { status, alias } = statusWord(match[1]);
      if (!status) continue;
      keep({ code: section.code, status, statusAlias: alias }, i, 'line');
      found = true;
    }
    if (!found) keep(section, section.line - 1, 'heading');
  }
  for (const item of read.lists) keep(item, item.line - 1, 'list');
  // A pointer can carry its own status. Read it by itself to separate a
  // second statement of status from an ordinary reference to the section.
  for (const duplicate of [...read.pointers, ...read.duplicates]) {
    if (duplicate.form === 'section') continue;
    const item = readNarrativeRoadmap(visible[duplicate.line - 1]).lists[0];
    if (item) keep(item, duplicate.line - 1, 'list');
  }
  return entries;
}

function replaceWord(line, entry, to) {
  const { form, word } = entry;
  if (form === 'line') return swapStatusWord(line, word, to);
  if (form === 'list') return swapListStatusWord(line, word, to);
  const pattern = /`([A-Za-z_]+)`(?=(?:\s+\([^)]*\))?\s*$)/;
  return line.replace(pattern, (whole, value) => value.toUpperCase() === word ? '`' + to + '`' : whole);
}

// Some older files have an extra table row. Keep all its formatting and
// annotations. A row may be updated only when it and the written entry agree.
function replaceTableWord(lines, row, from, to) {
  let header = row.line - 1;
  while (header > 0 && lines[header - 1].trim().startsWith('|')) header--;
  const layout = detectColumnLayout(splitRoadmapCells(lines[header].trim()));
  if (!layout) return null;
  const cells = lines[row.line - 1].split(/(?<!\\)\|/);
  const at = layout.statusCol + 1;
  if (cells[at]?.match(/[a-z_]+/i)?.[0].toUpperCase() !== from) return null;
  cells[at] = cells[at].replace(/[a-z_]+/i, to);
  return cells.join('|');
}

/** Only the explicitly changed feature is eligible. Neither a regeneration
 * nor editing another record gives permission to clear an existing hold. */
export function changeWrittenEntry(text, entries, { code, from, to, reportConflict }) {
  const places = entries.get(code) ?? [];
  const rows = parseRoadmap(text, { sourceLines: true }).filter(row => row.code === code);
  const untouched = () => {
    const message = `ROADMAP.md: check the status of ${code} in the file and its record. Conflicting or ambiguous entries were left intact.`;
    if (reportConflict) throw Error(message);
    console.warn(message);
    return text;
  };
  if (places.length !== 1 || rows.length > 1) return untouched();
  const entry = places[0];
  const table = rows[0];
  // Someone may have parked the section by hand, then explicitly confirmed
  // that same stop in Compose. Copy it to the old row only if the row still
  // matches the prior record. A different stop always wins over this edit.
  if (table && table.status !== entry.status) {
    if (entry.status !== to || table.status !== from || !changesHold({ to }) || changesHold({ from })) return untouched();
    const lines = text.split('\n');
    const updated = replaceTableWord(lines, table, from, to);
    if (updated === null) return untouched();
    lines[table.line - 1] = updated;
    return lines.join('\n');
  }
  if (entry.status === to) return text;
  // Starting an ordinary build sets only its record to IN_PROGRESS. Both
  // written copies can still agree on PLANNED when it ends or is stopped.
  // A different stop, or a disagreement between the copies, is never ours.
  const started = from === 'IN_PROGRESS' && entry.status === 'PLANNED';
  if (entry.status !== from && !started) return untouched();
  const lines = text.split('\n');
  const at = entry.index;
  const next = replaceWord(lines[at].replace(/\r$/, ''), entry, to);
  if (!next || next === lines[at].replace(/\r$/, '')) return untouched();
  if (rows.length) {
    const updated = replaceTableWord(lines, rows[0], entry.status, to);
    if (updated === null) return untouched();
    lines[rows[0].line - 1] = updated;
  }
  lines[at] = next + (lines[at].endsWith('\r') ? '\r' : '');
  return lines.join('\n');
}
