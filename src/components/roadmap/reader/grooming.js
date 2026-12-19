// Review signals are suggestions. Never infer a bug from its program or completion from an ID match.
import { isOpen } from './schedule.js';
import { match } from './model.js';

export const ageDays = 90;
export const checks = {
  priority: 'No priority',
  duplicates: 'Possible duplicates',
  placement: 'Check placement',
  classification: 'Check work class',
  status: 'Check completion',
  age: 'Change ' + ageDays + '+ days ago',
};

// Suggest a review only for explicit evidence. A program name never establishes a work class.
export function classConcern(row) {
  const title = row.title?.trim() ?? '';
  const bug = row.bug || /^BUG-/i.test(row.code ?? '') || /^(bug|fix|regression|hotfix)[: -]/i.test(title);
  const doc = /^(document|documentation|docs)[: -]/i.test(title);
  const review = /^review[: -]/i.test(title);
  const hints = [bug && 'fix', doc && 'plan/doc', review && 'review'].filter(Boolean);
  if (!hints.length || (hints.length === 1 && hints[0] === row.class)) return '';
  const evidence = row.bug ? 'Bug filing' : /^BUG-/i.test(row.code ?? '') ? 'BUG identifier' : 'Title';
  return evidence + ' suggests ' + hints.join(' or ') + '. Recorded class: ' + (row.class || 'none') + '.';
}

function titleKey(row, project) {
  const text = row.title
    ?.normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return text ? JSON.stringify([row.project ?? project, text]) : null;
}

export function reviewBacklog(data, index, project, events) {
  const blocks = new Map(data.blocks.map((g) => [g.id, g]));
  const rows = data.features.filter(
    (row) =>
      isOpen(row) &&
      !row.archived &&
      row.commitment !== 'active' &&
      (!project || (row.project ?? data.project) === project),
  );
  const titles = new Map(),
    latest = new Map();
  for (const row of rows) {
    const key = titleKey(row, data.project);
    if (!key) continue;
    if (!titles.has(key)) titles.set(key, []);
    titles.get(key).push(row);
  }
  const now = Date.parse(data.at);
  for (const event of events) {
    const time = Date.parse(event.ts);
    const id = index.resolve(event.id)?.id;
    if (id && time <= now && time > (latest.get(id) ?? -Infinity)) latest.set(id, time);
  }

  const entries = rows.map((row) => {
    const group = blocks.get(row.parent);
    const peers = (titles.get(titleKey(row, data.project)) ?? []).filter((other) => other.id !== row.id);
    const changed = latest.get(row.id);
    const reasons = {};
    const concern = classConcern(row);
    if (concern) reasons.classification = concern;
    if (!String(row.priority ?? '').trim()) reasons.priority = 'No priority is recorded.';
    if (row.ambiguous || peers.length)
      reasons.duplicates = [
        row.ambiguous && 'The roadmap lists this ID more than once.',
        peers.length && 'Another backlog title matches in this project after ignoring case, spacing and punctuation.',
      ]
        .filter(Boolean)
        .join(' ');
    if (!group || row.placed_by === 'unplaced' || row.parent === '@records')
      reasons.placement = 'No program group is assigned.';
    else if (group.status === 'PARKED') reasons.placement = 'This item is open in a parked group.';
    else if (row.itemParent && !index.byId.has(row.itemParent)) reasons.placement = 'The parent item is missing.';
    if (row.landedWork)
      reasons.status = 'This open ID also appeared in the landed-work register at import. Verify what shipped.';
    else if (row.statusNote) reasons.status = row.statusNote;
    if (changed != null) {
      if (now - changed >= ageDays * 86400000)
        reasons.age = 'The latest change found in the loaded history is at least ' + ageDays + ' days old.';
    }
    const flags = Object.keys(reasons);
    return { row, group, peers, changed, reasons, flags };
  });
  return summarize(entries);
}

export function summarize(entries) {
  const counts = Object.fromEntries(Object.keys(checks).map((key) => [key, 0]));
  let dated = 0,
    flagged = 0;
  for (const entry of entries) {
    if (entry.changed != null) dated++;
    if (entry.flags.length) flagged++;
    for (const key of entry.flags) counts[key]++;
  }
  return { entries, counts, dated, flagged };
}

export function filterReview(review, { check, bucket, query = '' }) {
  const text = query.trim().toLowerCase();
  return review.entries.filter(
    ({ row, group, flags }) =>
      (!bucket || row.parent === bucket) &&
      (!check || (check === 'flagged' ? flags.length : flags.includes(check))) &&
      (!text || group?.title.toLowerCase().includes(text) || match(row, text)),
  );
}

export function groupReview(entries, all) {
  const totals = new Map();
  for (const { row } of all) totals.set(row.parent, (totals.get(row.parent) ?? 0) + 1);
  const groups = new Map();
  for (const { row, group, flags } of entries) {
    if (!groups.has(row.parent))
      groups.set(row.parent, {
        id: row.parent,
        title: group?.title ?? 'Unassigned',
        total: totals.get(row.parent),
        count: 0,
        flagged: 0,
      });
    const summary = groups.get(row.parent);
    summary.count++;
    if (flags.length) summary.flagged++;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}
