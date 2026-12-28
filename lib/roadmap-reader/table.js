// Table roadmaps use the same header, status and escaping rules as the roadmap writer.
import { parseRoadmap, STATUS_TOKENS } from '../roadmap-parser.js';

export function tableRecords(text, file, itemTablesOnly = false) {
  const groups = new Map(),
    features = new Map(),
    skipped = [];
  for (const { code, phaseId, status, description, line } of parseRoadmap(text, { sourceLines: true, readPlanReferences: true, itemTablesOnly })) {
    if (code.startsWith('_anon_')) {
      skipped.push({ line, reason: 'unnamed-table-row' });
      continue;
    }
    if (features.has(code)) {
      skipped.push({ line, id: code, reason: 'duplicate-id' });
      continue;
    }
    const parent = phaseId || 'Unplaced';
    groups.set(parent, { level: 'block', id: parent, title: parent });
    features.set(code, {
      level: 'feature',
      id: code,
      parent,
      title: description || code,
      status,
      depends_on: [],
      source: { file, line, table: true },
    });
  }
  if (!features.size) return null;
  return { records: [...groups.values(), ...features.values()], not_parsed: skipped };
}

// A heading and its generated row describe one feature. Keep the heading's
// location, dependencies and title. A table is never evidence that an
// existing heading changed status. Only a matching record can supply that.
export function mergeItemTables(text, file, features, notParsed, { dateAt, titleOf, mode }) {
  const sources = new Map();
  if (!features.length || !mode || !text.includes('|')) return sources;
  const table = tableRecords(text, file, true);
  if (!table) return sources;
  const byId = new Map(features.map(row => [row.id, row]));
  for (const row of table.records) {
    if (row.level !== 'feature') continue;
    const { id, status, source: { line } } = row;
    const existing = byId.get(id);
    if (existing) {
      sources.set(id, { line, headingStatus: existing.status, status });
      continue;
    }
    if (!STATUS_TOKENS.includes(status)) {
      notParsed.push({ id, line, reason: 'unknown-status' });
      continue;
    }
    sources.set(id, { line, status });
    features.push({
      id, status, title: titleOf(row.title) || titleOf(id), level: 'feature', priority: null, parent: null, depends_on: [],
      source: { file, line }, last_changed: dateAt(line), _form: 'table', _section: row.parent,
    });
  }
  notParsed.push(...table.not_parsed.map(entry => ({ ...entry, table: true })));
  return sources;
}

// N declared sub-items legitimately use N rows of the parent. A heading
// duplicate is always separate evidence, even for a parent with sub-items.
export function excessTableRows(entries, subitems) {
  const seen = new Map();
  return entries.filter(row => {
    if (row.reason !== 'duplicate-id' || !subitems.has(row.id)) return true;
    const count = (seen.get(row.id) ?? 1) + 1;
    seen.set(row.id, count);
    return count > subitems.get(row.id);
  });
}
