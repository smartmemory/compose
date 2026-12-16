/**
 * initiative-paths-doubts.js (COMP-INITIATIVE-PATHS fix r2, M1): can two steps be called unlinked?
 *
 * A suspected link (config `unproven`) is never drawn. It still means the two ends are not known to be independent, and
 * neither is anything it would join through confirmed links. The same holds for a link a record and a plan disagree on, and
 * for a step whose plan is not proven to be this project's or comes after one that is not applied. Such a pair is not confirmed and stays out of every group.
 * The ops reader follows the same rules in claude/scripts/initiative_doubts.py; keep the two texts equal.
 */
const CODE = /[A-Za-z0-9][A-Za-z0-9_.-]*/g;
const uniq = (xs) => [...new Set(xs)];

/** The recorded codes a config text names: "A-1 (whole umbrella)" names A-1, "A-1, B-1" names both. */
function codesIn(text, recs) {
  if (recs.has(text)) return [text];
  return uniq((String(text ?? '').match(CODE) ?? []).map((t) => t.replace(/[.-]+$/, ''))).filter((t) => recs.has(t));
}

/** The codes and everything under them by parent: a link to an umbrella may be a link to any part of it. */
function withParts(codes, children) {
  const out = new Set(codes);
  for (const c of out) for (const k of [...new Set(children.get(c) ?? [])].sort()) out.add(k); // a Set walks what is added
  return [...out];
}

/** The unproven rows with both ends as codes, and one line per row that names no record. */
export function unprovenLinks(rows, recs, children) {
  const links = []; const unread = [];
  for (const row of rows) {
    const [to, from] = [row.dependent, row.prerequisite].map((t) => withParts(codesIn(t, recs), children));
    const text = row.dependent + ' may wait on ' + row.prerequisite;
    if (to.length && from.length) links.push({ to: new Set(to), from, text: text + ', which is not proven: ' + row.why });
    else unread.push('Unproven link: ' + text + '. One end names no record, so no pair of steps is held back by it.');
  }
  return { links, unread };
}

/**
 * -> (a, b) => why no link between two steps can be ruled out, or null. `prereqsOf` = the open prerequisites of a code,
 * `upstream` = everything it waits on by confirmed links, `isOpen` = a code that is not done.
 */
export function doubtsOf({ recs, links, disputed, prereqsOf, upstream, isOpen }) {
  const walks = new Map();
  /** Every step reached over confirmed and unproven links -> the first unproven link on the way (null = confirmed only). */
  const walk = (start) => {
    if (walks.has(start)) return walks.get(start);
    const seen = new Map([[start, null]]);
    for (const [c, via] of seen) {
      for (const d of prereqsOf(c)) if (!seen.has(d)) seen.set(d, via);
      for (const l of links) if (l.to.has(c)) for (const d of l.from) if (isOpen(d) && !seen.has(d)) seen.set(d, via ?? l.text);
    }
    walks.set(start, seen);
    return seen;
  };
  return (a, b) => {
    const near = new Set([a, b, ...upstream(a), ...upstream(b)]);
    if (disputed.some((d) => near.has(d.from) && near.has(d.to))) return 'A record and a plan disagree about a link between them.';
    const [wa, wb] = [walk(a), walk(b)];
    for (const c of [...wa.keys(), ...wb.keys()]) {
      const r = recs.get(c);
      if (r?._unclearPlan && !r._plan) return 'Plan ' + r._unclearPlan + ' names ' + c + ' and is not proven to be this project\'s, so its links are unknown.';
      if (r?._plan?.unclear) return r._plan.unclear;
      if (r?._malformed) return 'The record of ' + c + ' has a malformed ' + r._malformed.join(' and ') + ', so its links are not confirmed.';
    }
    const via = wa.get(b) ?? wb.get(a);
    return via ? via + (/[.!?]$/.test(via) ? '' : '.') : null;
  };
}