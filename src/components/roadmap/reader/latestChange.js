// COMP-ROOM-ROADMAP, flow 118: which recorded roadmap change matters, and what it says in one plain sentence. Pure.
//
// The rule is fixed and said on screen: an item added or removed, or a new status, priority, phase, prerequisite or plan
// choice. A new wording or link alone does not count. A value nobody recorded is named as not recorded, never guessed.
//
// 1. The rule: kindsOf, matters
// 2. The words: sentence
// 3. The pick: latestChange, changesIn
import { statusWord } from '../../../lib/statusWord.js';
import { day, timeline } from './historyModel.js';
import { done, inactive } from './model.js';
import { within } from './historyLinks.js';

export const RULE =
  'Counts an item added or removed, and a new status, priority, phase, prerequisite or plan choice. New wording alone does not count.';

/** Date, time and zone, in the reader's own zone. */
export const when = (ts) => new Date(ts).toLocaleString(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

// ---- 1. The rule ----------------------------------------------------------------------------------------------------------
const FIELDS = ['status', 'priority', 'phase', 'depends_on', 'commitment'];
const LOGGED = {
  add_roadmap_entry: 'added',
  remove_roadmap_entry: 'removed',
  set_feature_status: 'status',
  record_completion: 'status',
  set_feature_priority: 'priority',
};
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What of a timeline row counts. A feature log row names its tool; a plan comparison and a Compose change carry both sides. */
export function kindsOf(e) {
  if (e.tool) {
    const kind = LOGGED[e.tool];
    const unchanged = e.before && e.after && same(e.before[kind], e.after[kind]);
    return kind && !unchanged ? [kind] : [];
  }
  if (!e.before) return ['added'];
  if (!e.after) return ['removed'];
  return FIELDS.filter((key) => !same(e.before[key], e.after[key]));
}
export const matters = (e) => Number.isFinite(Date.parse(e.ts)) && kindsOf(e).length > 0;

// ---- 2. The words ---------------------------------------------------------------------------------------------------------
const LABEL = { status: 'Status', priority: 'Priority', phase: 'Phase', commitment: 'Plan choice' };
const PLAN = { active: 'in the active plan', backlog: 'in the backlog' };
const word = (kind, value) => (kind === 'status' ? statusWord(value) : kind === 'commitment' ? (PLAN[value] ?? value) : String(value));

function moved(kind, e) {
  const from = e.before?.[kind];
  const to = e.after?.[kind];
  if (e.tool === 'record_completion' && !to) return 'Recorded as completed';
  // Both sides of a comparison were read, so an empty field there is a fact. In a log row it was only not written down.
  if (!e.tool) return LABEL[kind] + ' changed from ' + (from ? word(kind, from) : 'none') + ' to ' + (to ? word(kind, to) : 'none');
  if (!to) return LABEL[kind] + ' changed, new value not recorded';
  return LABEL[kind] + ' changed ' + (from ? 'from ' + word(kind, from) + ' to ' + word(kind, to) : 'to ' + word(kind, to) + ', earlier value not recorded');
}

function prerequisites(e, name) {
  const from = e.before.depends_on ?? [];
  const to = e.after.depends_on ?? [];
  const list = (title, ids) => ids.length > 0 && title + ' ' + ids.map(name).join(', ');
  return [
    list('Now also needs', to.filter((id) => !from.includes(id))),
    list('No longer needs', from.filter((id) => !to.includes(id))),
  ].filter(Boolean).join('. ') || 'Order of prerequisites changed';
}

export function sentence(e, name = (id) => id) {
  return kindsOf(e).map((kind) =>
    kind === 'added' ? 'Added to the roadmap'
      : kind === 'removed' ? 'Removed from the roadmap'
        : kind === 'depends_on' ? prerequisites(e, name)
          : moved(kind, e)).join('. ');
}

// ---- 3. The pick ----------------------------------------------------------------------------------------------------------
const TOUCHED = 3;
/** Rows recorded in one step: one plan version, or one batch. Two rows that only share a time are not one step. */
const step = (e) => e.batch ? 'batch ' + e.batch : !e.tool && !e.sequence ? e.source + ' ' + e.ts : e.key;

export const changesIn = (history, period) => timeline(history).filter((e) => matters(e) && within(period, day(e.ts)));

/** The newest change that counts, with the work the same step touched. `features`: the items the roadmap holds now. */
export function latestChange(history, features = [], period = null) {
  const [e, ...older] = changesIn(history, period);
  if (!e) return null;
  const titles = new Map(features.map((f) => [f.id, f.title]));
  const name = (id) => titles.get(id) || id;
  const titled = (row) => titles.get(row.id) || row.after?.title || row.before?.title || row.id;
  const others = [...new Map(older.filter((row) => step(row) === step(e) && row.id !== e.id).map((row) => [row.id, titled(row)])).values()];
  return {
    key: e.key,
    ts: e.ts,
    day: day(e.ts),
    title: titled(e),
    sentence: sentence(e, name),
    others: others.slice(0, TOUCHED),
    more: Math.max(0, others.length - TOUCHED),
    waiting: features.filter((f) => f.depends_on?.includes(e.id) && !done(f) && !inactive(f)).length,
  };
}
