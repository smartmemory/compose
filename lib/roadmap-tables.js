/**
 * roadmap-tables.js: the tables of ROADMAP.md that list features, read in one way by everyone who reads or writes the file.
 * Everything here is pure and works on lines.
 */
import { detectColumnLayout, parseStatusToken, splitRoadmapCells } from './roadmap-parser.js';
import { FEATURE_CODE_RE_STRICT } from './feature-code.js';

const isRow = (line) => /^\s*\|.*\|\s*$/.test(line ?? '');
const isDivider = (line) => isRow(line) && splitRoadmapCells(line).every((cell) => /^[-:]+$/.test(cell));

// Clearing a line leaves the rows on either side in the same feature table.
// A second table (a header followed by a divider) is always independent.
export function bridgesFeatureRows(lines, index) {
  return lines[index].trim() === '' && isRow(lines[index + 1]) && !isDivider(lines[index + 2]);
}

/** The columns of a table that lists features, or null: such a table ends in a status and has a column of codes. */
export function featureColumns(header) {
  const layout = detectColumnLayout(header);
  if (layout.codeCol < 0 || !/^status$/i.test(header.at(-1))) return null;
  const own = header.map((_, i) => i).filter((i) => ![layout.codeCol, layout.descCol, layout.statusCol].includes(i) && header[i] !== '#');
  return { ...layout, own };
}

/** The code a cell names, in capitals, or null. */
export const codeOf = (cell) => (FEATURE_CODE_RE_STRICT.test(String(cell ?? '').toUpperCase()) ? cell.toUpperCase() : null);

/** What a person wrote into a feature row beside the values of the record: own columns, and words after the status. */
export function ownCells(cells, columns) {
  const status = (cells[columns.statusCol] ?? '').replace(/\*\*/g, '').trim();
  // Only a recognized status belongs to the generator. A note may occupy the whole cell.
  const word = parseStatusToken(status);
  return [...columns.own.map((i) => cells[i] ?? ''), word ? status.slice(word.length).trim() : status].filter((cell) => cell && !/^[—-]$/.test(cell));
}

/**
 * The first table of features.
 * @param {string[]} lines
 * @param {boolean[]} open whether a line is text of the roadmap: false inside code blocks and preserved sections
 * @param {Set<string>} registered the codes that have a record
 * @returns {{start: number, end: number, header: string[], columns: object, rows: {line: string, cells: string[]}[]}|null} end is exclusive
 */
export function firstFeatureTable(lines, open, registered) {
  for (let i = 0; i < lines.length; i++) {
    if (!open[i] || !isRow(lines[i])) continue;
    const start = i, rows = [];
    for (i++; i < lines.length && open[i]; i++) {
      // A blank line between two rows is no end, unless the next row is the head of another table.
      if (open[i + 1] && bridgesFeatureRows(lines, i)) continue;
      if (!isRow(lines[i])) break;
      if (!isDivider(lines[i])) rows.push({ line: lines[i], cells: splitRoadmapCells(lines[i]) });
    }
    const header = splitRoadmapCells(lines[start]);
    const columns = featureColumns(header);
    // A table of a person may end in a status too. It lists features when it says so, or when one of its rows has a record.
    if (columns && (/^(feature|id)$/i.test(header[columns.codeCol]) || rows.some(({ cells }) => registered.has(codeOf(cells[columns.codeCol]))))) return { start, end: i, header, columns, rows };
    i--;
  }
  return null;
}
