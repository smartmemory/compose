// A change made in Compose is written down twice: in its receipt, and in the commit that later saves the record. This tells
// which part of a commit the receipts already say, so the timeline shows every change once and loses none (C9-G04-4). Pure.
//
// The commits are walked oldest first. Per item and field, the receipts since the last commit make a chain of values:
//   the end of the chain is exactly what the commit changed  -> the receipts say it, the commit's field is left out
//   the chain covers one end of it                           -> only the rest is the commit's own change
//   anything else                                            -> both stay, marked as possibly the same
//
// 1. What both sides can say about a field
// 2. One field of one commit
// 3. The walk
const NONE = '-';
const ITEM = 'item'; // whether the item is there at all

// ---- 1. What both sides can say about a field ---------------------------------------------------------------------------
const plain = (v) => v ?? null;
const FIELDS = {
  title: plain,
  status: plain,
  priority: plain,
  phase: plain,
  parent: plain,
  commitment: (v) => v ?? 'backlog',
  depends_on: (v) => [...new Set((v ?? []).filter((id) => !id.endsWith(' (advisory)')))].sort(),
};
const NAMES = [ITEM, ...Object.keys(FIELDS)];
const code = (id) => id.slice(id.indexOf(':') + 1);

/** The value as text, so two of them compare. The commit names an item without a title by its code. */
function valueOf(row, field, id) {
  if (!row) return NONE;
  if (field === ITEM) return ITEM;
  return JSON.stringify(FIELDS[field](field === 'title' ? row.title || code(id) : row[field]));
}

// A commit's time has no parts of a second.
const second = (ts) => Math.floor(Date.parse(ts) / 1000);

/** Map "id field" -> the steps of the receipts, oldest first: {from, to, at, key}. */
function stepsOf(receipts) {
  const steps = new Map();
  for (const e of [...receipts].sort((a, b) => a.sequence - b.sequence))
    for (const field of NAMES) {
      const [from, to] = [e.before, e.after].map((row) => valueOf(row, field, e.id));
      if (from === to) continue;
      const name = e.id + ' ' + field;
      if (!steps.has(name)) steps.set(name, []);
      steps.get(name).push({ from, to, at: second(e.ts), key: receiptKey(e) });
    }
  return steps;
}
export const receiptKey = (e) => e.sequence + ' ' + e.id;

// ---- 2. One field of one commit -----------------------------------------------------------------------------------------
/** What of `from` -> `to` is the commit's own: {from, to, said, maybe, left}. `said`, `maybe`: steps. `left`: steps still open. */
function own(from, to, steps) {
  const last = steps.at(-1);
  if (!last || last.to === from) return { from, to, said: [], maybe: [], left: [] };
  let first = steps.length - 1;
  const starts = [first];
  while (first > 0 && steps[first - 1].to === steps[first].from) starts.push(--first);
  const run = steps.slice(starts.find((i) => steps[i].from === from) ?? first);
  const [x, y] = [run[0].from, last.to];
  const unsure = { from, to, said: [], maybe: steps, left: [] };
  if (run.some((s) => s.doubt)) return unsure;
  if (x === from && y === to) return { from: to, to, said: run, maybe: [], left: [] };
  // The commit stopped at a value in the middle: saved before the later receipts, or put back by hand after them.
  const middle = run.findIndex((s) => s.to === to);
  if (x === from && middle >= 0)
    return { ...unsure, maybe: run, left: run.slice(middle + 1).map((s) => ({ ...s, doubt: true })) };
  if (x === from) return { from: y, to, said: run, maybe: [], left: [] };
  if (y === to && first === 0) return { from, to: x, said: run, maybe: [], left: [] };
  return unsure;
}

// ---- 3. The walk --------------------------------------------------------------------------------------------------------
/**
 * `history`: {events, revisions newest first, next}. Answers {commits, saved, maybe}:
 *   commits  "sha id" -> null (the receipts say all of it) or {before, after, rest, maybe}
 *   saved    receipt key -> {sha, ts} of the commit that carries it
 *   maybe    keys of the receipts that are possibly the same as a commit's change
 */
export function receiptsInGit({ events, revisions, next }) {
  const steps = stepsOf(events.filter((e) => e.sequence));
  const records = revisions.filter((r) => r.kind === 'records');
  const commits = new Map(), saved = new Map(), maybe = new Set();
  if (!steps.size || !records.length) return { commits, saved, maybe };
  // An older commit that is not read yet can be the one that carries a receipt made before the oldest one read.
  const unread = next && revisions.length === records.length ? second(records.at(-1).ts) : -Infinity;
  for (const list of steps.values()) for (const step of list) step.doubt = step.at <= unread;
  for (const { sha, ts, changes } of [...records].reverse())
    for (const change of changes ?? []) {
      const found = split(change, second(ts), steps);
      if (!found) continue;
      const { said, unsure, ...row } = found;
      commits.set(sha + ' ' + change.id, row.before === row.after ? null : row);
      for (const key of said) if (!saved.has(key)) saved.set(key, { sha, ts });
      for (const key of unsure) maybe.add(key);
    }
  return { commits, saved, maybe };
}

/** null: no receipt touches this change, it stays as it is. */
function split({ id, before, after }, at, steps) {
  const said = new Set(), unsure = new Set(), sides = {};
  for (const field of NAMES) {
    const [from, to] = [before, after].map((row) => valueOf(row, field, id));
    const list = steps.get(id + ' ' + field) ?? [];
    const until = list.filter((s) => s.at <= at);
    if (from === to || !until.length) {
      sides[field] = { from, to };
      continue;
    }
    const part = own(from, to, until);
    sides[field] = part;
    steps.set(id + ' ' + field, [...part.left, ...list.filter((s) => s.at > at)]);
    for (const s of part.said) said.add(s.key);
    for (const s of part.maybe) unsure.add(s.key);
  }
  if (!said.size && !unsure.size) return null;
  const known = after ?? before;
  const side = (end) => {
    if (sides[ITEM][end] === NONE) return null;
    const row = { ...known };
    for (const field of Object.keys(FIELDS)) {
      const text = sides[field][end] === NONE ? sides[field][end === 'from' ? 'to' : 'from'] : sides[field][end];
      if (text !== NONE && text !== valueOf(known, field, id)) row[field] = JSON.parse(text);
    }
    return row;
  };
  const changed = NAMES.some((field) => sides[field].from !== sides[field].to);
  return {
    before: changed ? side('from') : null, after: changed ? side('to') : null,
    rest: said.size > 0, maybe: unsure.size > 0, said, unsure,
  };
}
