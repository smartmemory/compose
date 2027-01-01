import { initiativeFromSearch } from '../../../../lib/view-keys.js';
import { resolvePick } from '../../../overview/initiativePick.js';
import { combinedIndex, shortlistPlan, workKey } from './shortlist.js';

const issues = {
  missing: 'Source outside these roadmaps',
  ambiguous: 'More than one possible owner',
  changed: 'Record changed since this reading',
  unassigned: 'Owner assignment needed',
  disputed: 'Source needs review',
};

function exclusion(entry, id, holds) {
  if (!id) return issues[entry?.reason] || 'Record unavailable';
  if (entry.kind === 'running') return 'Already in progress';
  if (entry.kind === 'out') return entry.effective || 'Outside open work';
  if (entry.kind !== 'open') return 'Conflicting evidence';
  if (!entry.rooted) return 'Context only';
  if (entry.waits?.length) return 'Waiting on ' + entry.waits.join(', ');
  if (entry.block) return entry.block;
  return holds.get(id);
}

// A focused step takes precedence. Never broaden a broken or ambiguous link.
export function initiativeScope(family, from) {
  const reading = family.initiative;
  const pick = initiativeFromSearch(from);
  const empty = { pick, rows: [], eligible: new Set() };
  if (!reading || !pick?.revision || reading.revision !== pick.revision)
    return { ...empty, error: 'Reading unavailable.' };
  const { tree, trees, target, step, mismatch } = resolvePick(reading, pick);
  if (mismatch.length) return { ...empty, error: mismatch.join(' ') };
  if (pick.target && trees.filter(t => t.targets.some(x => x.key === pick.target)).length > 1)
    return { ...empty, error: 'Choose an initiative for this target in Dependencies.' };
  if (pick.scoped && (!target || (step && !target.scope.includes(step))))
    return { ...empty, error: 'Check the target and step in Dependencies.' };
  const codes = new Set(step ? [step] : target?.scope ?? trees.flatMap(t => t.members));
  const name = step || target?.name || tree?.name || 'All initiatives';
  const rows = [...codes].map(code => {
    const entry = reading.entries[code];
    const match = entry?.match;
    return { code, entry, id: match && workKey(match.workspace, match.id) };
  });
  const { holds } = shortlistPlan(combinedIndex(family), rows.map(r => r.id).filter(Boolean), 1);
  const eligible = new Set();
  for (const row of rows) {
    row.reason = exclusion(row.entry, row.id, holds) || (!reading.complete && 'Incomplete reading');
    if (!row.reason) eligible.add(row.id);
  }
  return { pick, name, rows, eligible };
}
