// Table roadmaps use the same header, status and escaping rules as the roadmap writer.
import { parseRoadmap } from '../roadmap-parser.js';

export function tableRecords(text, file) {
  const groups = new Map(),
    features = new Map(),
    skipped = [];
  for (const { code, phaseId, status, description, line } of parseRoadmap(text, { sourceLines: true, readPlanReferences: true })) {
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
