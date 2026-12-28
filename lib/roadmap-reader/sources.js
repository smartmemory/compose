// Supplemental evidence for narrative roadmaps. Read literal rows only, never execute project HTML.
import { readdirSync, lstatSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { readFeatures } from '../roadmap-records-build.js';
import { entryAt } from '../roadmap-entry-read.js';

const closed = new Set(['COMPLETE', 'DONE', 'LANDED', 'SHIPPED']);
export function openLinks(root, path, features, read) {
  const file = join(dirname(path), 'roadmap-graph.html');
  let text;
  try {
    text = read(root, file, 16 * 1024 * 1024);
  } catch {
    return null;
  }
  const source = relative(root, file);
  const rows = text.match(/^[ \t]*const edges\s*=\s*\[([\s\S]*?)^[ \t]*\];/m)?.[1];
  if (!rows) return { source, unsupported: true };
  const byId = new Map(features.map((f) => [f.id, f]));
  const report = { source, added: 0, unmatched: [], ignored: 0 };
  for (const line of rows.split('\n')) {
    if (!line.trim() || line.trimStart().startsWith('//')) continue;
    const m = line.match(
      /^\s*\{\s*source:\s*'([\w.-]+)',\s*target:\s*'([\w.-]+)',\s*type:\s*'(\w+)'\s*\},?\s*(?:\/\/.*)?$/,
    );
    if (!m) {
      report.ignored++;
      continue;
    }
    const [, from, to, type] = m;
    if (type !== 'dep') continue;
    const row = byId.get(to),
      parent = byId.get(from);
    if (!row || !parent || closed.has(row.status) || closed.has(parent.status)) {
      report.unmatched.push({ from, to });
      continue;
    }
    if (row.depends_on.includes(from)) continue;
    if (row.alternative || (row.dependencySource && row.dependencySource !== 'graph')) {
      (row.graphDifference ??= []).push(from);
      continue;
    }
    row.depends_on.push(from);
    row.dependencySource = 'graph';
    report.added++;
  }
  return report;
}

// Older archives predate the standard section format. Require an exact dated completion
// or a named feature with its own status line. Keep the original lines for the inspector.
function legacyRows(lines, file, wanted) {
  const rows = [];
  let fenced = false;
  for (const [i, line] of lines.entries()) {
    if (/^\s*[\x60]{3}/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const list = line.match(/^\s*[-*] ✅ \*\*([\w.-]+)\*\*:\s*(.+?) — COMPLETE \(\d{4}-\d\d-\d\d\)/);
    const heading = line.match(/^#{2,3} Feature:\s*(.+?) \(([\w.-]+)\)\s*$/);
    const id = list?.[1] ?? heading?.[2];
    if (!id || !wanted.has(id)) continue;
    const status = list
      ? 'COMPLETE'
      : lines
          .slice(i + 1, i + 4)
          .find((l) => l.trim())
          ?.match(/^\*\*Status:\*\*\s*(?:✅\s*)?([A-Z_]+)\b/)?.[1];
    rows.push({ id, status, title: list?.[2] ?? heading[1], source: { file, line: i + 1 } });
  }
  return rows;
}

// The JSON index is derived. Use exact IDs in the text archives and retain the cited entry as evidence.
export function archiveEntries(root, path, features, skipped, read, requested = []) {
  return scanArchive(root, path, features, skipped, read, requested, closed);
}

// Ideas may cite a superseded decision. This broader set must never be used
// to satisfy dependencies or to add a record to a plan.
export function historicalClaims(root, path, read, requested) {
  return scanArchive(root, path, [], [], read, requested, new Set([...closed, 'SUPERSEDED']));
}

function scanArchive(root, path, features, skipped, read, requested, statuses) {
  const folder = join(dirname(path), 'archive');
  const entries = new Map(),
    references = [];
  const wanted = new Set([...requested, ...features.flatMap((f) => f.depends_on)]);
  for (const f of [...features, ...skipped]) if (f.reason !== 'unquoted-status') wanted.delete(f.id);
  const found = new Map();
  let count = 0;
  try {
    if (!lstatSync(folder).isDirectory()) throw new Error('Archive directory unavailable');
    const files = readdirSync(folder)
      .filter((n) => /^ROADMAP_ARCHIVE_[\w.-]+\.md$/.test(n))
      .sort();
    for (const name of files) {
      const file = join(folder, name);
      const text = read(root, file, 16 * 1024 * 1024);
      const lines = text.split('\n');
      const parsed = readFeatures(text, {
        times: [],
        inSlice: (id) => wanted.has(id),
        knownDep: () => true,
        explicitEdges: true,
        roadmapFile: relative(root, file),
      });
      count++;
      for (const row of parsed.notParsed) wanted.delete(row.id);
      for (const { id, status, title, source } of [
        ...parsed.features,
        ...legacyRows(lines, relative(root, file), wanted),
      ]) {
        if (found.has(id) || !statuses.has(status)) {
          wanted.delete(id);
          continue;
        }
        const entry = entryAt(lines, source.line, { mustName: id, sourceRel: source.file });
        found.set(id, {
          row: {
            id,
            title,
            status,
            source,
            archived: true,
            level: 'feature',
            parent: '@archive',
            depends_on: [],
            files: {},
          },
          entry,
        });
      }
    }
  } catch {
    // An unreadable file can hide a duplicate. Don't assert uniqueness across a partial archive.
    return { entries, references, count, unavailable: true };
  }
  for (const [id, { row, entry }] of found) {
    if (!wanted.has(id)) continue;
    references.push(row);
    entries.set(id, entry);
  }
  return { entries, references, count };
}
