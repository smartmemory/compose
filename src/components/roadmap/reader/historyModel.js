import { statusWord } from '../../../lib/statusWord.js';
import { summarizeFactors } from './planningFactors.js';
import { receiptKey, receiptsInGit } from './receiptsInGit.js';
// Timeline dates and filter boundaries use the same local calendar.
export function day(ts) {
  const d = new Date(ts);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

const names = {
  class: 'Work class',
  level: 'Level',
  parent: 'Parent',
  build: 'Build requirements',
  link: 'Link',
  value: 'Recorded value',
  status: 'Status',
  commitment: 'Plan selection',
  priority: 'Priority',
  planningFactors: 'Planning factors',
  phase: 'Phase',
  title: 'Title',
  depends_on: 'Prerequisites',
};

export function summarize(change) {
  const { before, after } = change;
  if (!before || !after)
    return { ...change, title: !before ? 'Added to roadmap' : 'Removed from roadmap', fields: Object.keys(names) };
  const fields = Object.keys(names).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return { ...change, title: fields.map((key) => names[key]).join(', ') + ' changed', fields };
}

/** Pages newest first. A page starts with the row that closed the one before it, this time with its changes. */
export const joinPages = (pages) => ({
  ...pages[0],
  next: pages.at(-1).next,
  revisions: pages.flatMap((page, i) => (i === pages.length - 1 ? page.revisions : page.revisions.slice(0, -1))),
});

export function timeline(history) {
  // A receipt and the commit that saved it say one change. What no receipt says stays.
  const said = receiptsInGit(history);
  const commits = history.revisions.flatMap(({ sha, ts, actor, reason, changes }) =>
    (changes || []).flatMap((c) => {
      const part = said.commits.get(sha + ' ' + c.id);
      if (part === null) return [];
      return {
        ...summarize(part ? { ...c, before: part.before, after: part.after } : c),
        ...(part && { overlap: part.maybe ? 'maybe' : 'rest' }),
        key: sha + '-' + c.id,
        ts,
        actor,
        reason,
        source: 'Git · ' + sha.slice(0, 9),
      };
    }),
  );
  const events = history.events.map((e, i) => {
    if (e.sequence)
      return {
        ...summarize(e),
        ...(said.saved.has(receiptKey(e)) && { saved: said.saved.get(receiptKey(e)) }),
        ...(said.maybe.has(receiptKey(e)) && { overlap: 'maybe' }),
        key: 'change-' + e.sequence + (e.batch ? '-' + e.id : ''),
        source: 'Compose · ' + (e.operation === 'file-proposal' ? 'Proposal filed' : e.operation),
      };
    const field =
      {
        set_feature_status: 'status',
        record_completion: 'status',
        set_feature_priority: 'priority',
        add_feature_link: 'link',
        remove_feature_link: 'link',
      }[e.tool] || 'value';
    return {
      ...e,
      key: 'log-' + i,
      id: e.code,
      source: 'Feature log',
      title: e.tool.replaceAll('_', ' '),
      fields: [field],
      before: e.from ? { [field]: e.from } : null,
      after: e.to ? { [field]: e.to } : null,
    };
  });
  return [...commits, ...events].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
}

/** What a row says about its other record, or null. */
export const overlapNote = ({ overlap, sequence }) =>
  overlap === 'maybe'
    ? 'Possibly the same change as one ' + (sequence ? 'saved in Git' : 'made in Compose') + '. Both are listed.'
    : overlap === 'rest' ? 'This commit also saved changes made in Compose. They have their own rows.' : null;

// Fold contiguous, verified pairs oldest first. Ambiguous IDs never re-enter a comparison.
export function compare(revisions, old, recent) {
  const changes = new Map(),
    ignored = new Set();
  if (old <= recent || !revisions[old] || !revisions[recent]) return null;
  for (let i = old - 1; i >= recent; i--) {
    const rev = revisions[i];
    if (rev.base !== revisions[i + 1].sha) return null;
    for (const id of rev.omitted) ignored.add(id);
    for (const row of rev.changes) {
      const before = changes.has(row.id) ? changes.get(row.id).before : row.before;
      changes.set(row.id, { ...row, before });
    }
  }
  const rows = [...changes.values()].filter(
    (r) => !ignored.has(r.id) && JSON.stringify(r.before) !== JSON.stringify(r.after),
  );
  return { rows: rows.map(summarize), ignored: ignored.size };
}

export function describe(row, fields) {
  if (!row) return 'No recorded value';
  return fields
    .map((k) =>
      k === 'planningFactors'
        ? summarizeFactors(row[k]).join('\n') || 'Planning factors unknown'
        : names[k] + ': ' + (Array.isArray(row[k]) ? row[k].join(', ') || 'None'
          : k === 'status' ? statusWord(row[k]) : row[k] || 'Unknown'),
    )
    .join('\n');
}
