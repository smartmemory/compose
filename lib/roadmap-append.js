/**
 * roadmap-append.js — COMP-NEWUSER-README-1: append a feature row to ROADMAP.md
 * in the column shape the target table already has.
 *
 * `compose feature` used to write a fixed 4-column row (`# | code | desc | status`)
 * into whatever table it found. The table `compose init` scaffolds is 3-column
 * (`# | Item | Status`), so the new row was ragged and `compose roadmap` then
 * exited with "no named feature rows were parsed". The writer now reads the
 * header, and when the table has no Feature column it adds one first (existing
 * rows get `—`, which the parser already reads as anonymous, exactly as before).
 */
import { splitRoadmapCells, detectColumnLayout } from './roadmap-parser.js';
import { cutPhases } from './roadmap-preservers.js';

const ROW_RE = /^\s*\|/;

function cellsOf(line) {
  return splitRoadmapCells(line.trim());
}

function join(cells) {
  return `| ${cells.join(' | ')} |`;
}

/** The line with one cell more after its first. The rest of it stays as it was written. */
const withSecondCell = (line, cell) => line.replace(/^(\s*\|(?:\\.|[^|\\])*\|)/, (first) => first + cell + '|');

/**
 * Find tables as { start, end } line ranges (header at start, last row at end).
 * A table in a code block or in a preserved section is a person's text, not a list of features.
 */
function findTables(lines, open) {
  const isRow = (i) => open[i] && ROW_RE.test(lines[i]);
  const tables = [];
  let i = 0;
  while (i < lines.length) {
    if (!isRow(i)) { i++; continue; }
    const start = i;
    while (i < lines.length && isRow(i)) i++;
    tables.push({ start, end: i - 1 });
  }
  return tables;
}

/**
 * @param {string} roadmap  ROADMAP.md text
 * @param {string} code     feature code
 * @param {string} description
 * @param {string} [status] Current record status when adding a missing row.
 * @returns {{ text: string, itemNumber: number }}
 */
export function appendFeatureRow(roadmap, code, description, status = 'PLANNED') {
  const { lines, open, phases } = cutPhases(roadmap);
  const nums = lines.filter((_line, i) => open[i]).map((line) => parseInt(line.match(/^\| (\d+) \|/)?.[1], 10)).filter(Boolean);
  const itemNumber = nums.length > 0 ? Math.max(...nums) + 1 : 1;
  const safeDesc = String(description).replace(/\|/g, '\\|');

  const cr = roadmap.includes('\r\n') ? '\r' : '';
  const tables = findTables(lines, open);

  // Target: the first item table (header starts with `#` or `ID`, last cell is
  // Status) that holds a PLANNED row, else the first one of the Features group.
  const group = phases.find((p) => p.title === 'Features');
  const items = tables.filter((t) => {
    if (t.end - t.start < 2) return false;
    const header = cellsOf(lines[t.start]).map((c) => c.toLowerCase());
    if (header.length < 3) return false;
    if (header[0] !== '#' && header[0] !== 'id') return false;
    return header[header.length - 1] === 'status';
  });
  const target = items.find((t) => lines.slice(t.start + 2, t.end + 1).some((l) => /\|\s*PLANNED\s*\|\s*$/.test(l)))
    ?? items.find((t) => group && t.start > group.start && t.start < group.end);

  if (!target) {
    const table = `| # | Feature | Item | Status |\n|---|---------|------|--------|\n| ${itemNumber} | ${code} | ${safeDesc} | ${status} |\n`;
    // A second "## Features" beside the one that is there would stop every later write of the file.
    if (group) {
      lines.splice(group.start + 1, 0, ...('\n' + table).replace(/\n$/, '').split('\n').map((line) => line + cr));
      return { text: lines.join('\n'), itemNumber };
    }
    return { text: roadmap + ('\n\n## Features\n\n' + table).replace(/\n/g, cr + '\n'), itemNumber };
  }

  const header = cellsOf(lines[target.start]);
  let layout = detectColumnLayout(header);

  if (layout.codeCol === -1) {
    // `# | Item | Status` (anonymous). Insert a Feature column after the first
    // column in the header, separator and every row of this table.
    for (let r = target.start; r <= target.end; r++) {
      const divider = cellsOf(lines[r]).every((c) => /^[-:]+$/.test(c));
      lines[r] = withSecondCell(lines[r], r === target.start ? ' Feature ' : divider ? '---' : ' — ');
    }
    layout = detectColumnLayout(cellsOf(lines[target.start]));
  }

  const width = cellsOf(lines[target.start]).length;
  const row = new Array(width).fill('');
  if (header[0].toLowerCase() === '#' || layout.codeCol !== 0) row[0] = String(itemNumber);
  row[layout.codeCol] = code;
  row[layout.descCol] = safeDesc;
  row[layout.statusCol] = status;
  lines.splice(target.end + 1, 0, join(row) + cr);
  return { text: lines.join('\n'), itemNumber };
}