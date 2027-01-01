// Steps of one effort can carry the same title, or titles that only differ far past what a card shows.
// Those get a short name that says which step it is. The full title stays on hover, for screen readers and in the drawer.

/** A common start this long fills most of a graph card. */
const SHARED_START = 24;
/** A record id standing in for a title, such as ABC-NEXT-THING-1. */
const RECORD_ID = /^[A-Z0-9]+(?:-[A-Z0-9]+){2,}$/;

/** Short names for steps that cannot be told apart. Map: step id -> label. Other steps keep their title. */
export function shortNames(effort) {
  const names = new Map();
  for (const piece of effort.pieces) {
    const name = String(piece.name ?? '');
    const others = effort.pieces.filter((p) => p !== piece).map((p) => String(p.name ?? ''));
    const twin = others.includes(name);
    const shared = Math.max(0, ...others.map((other) => sharedLength(name, other)));
    if (!twin && shared < SHARED_START && !RECORD_ID.test(name)) continue;
    const label = stepWords(effort, piece) ?? (twin ? null : ownEnd(name, shared));
    if (label) names.set(piece.id, label);
  }
  return names;
}

/** The step's own name in words ("fix_round" -> "Fix round"), or null when it is only a number or a code. */
function stepWords(effort, piece) {
  const prefix = effort.id + '#';
  const id = String(piece.id);
  const key = piece.workflow?.step ?? piece.recorded?.step ?? (id.startsWith(prefix) ? id.slice(prefix.length) : null);
  if (!key || RECORD_ID.test(key) || /^(?=.*\d)[0-9a-f]{6,}$/i.test(key)) return null;
  const words = key.replace(/[-_]+/g, ' ').trim();
  if (!/[a-z]{2}/i.test(words) || /^(?:step|task|unit)\s*\d+$/i.test(words)) return null;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function sharedLength(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  return i;
}

/** What follows the shared start, from a word boundary, taking earlier words until it says something. */
function ownEnd(name, shared) {
  if (shared >= name.length) return null;
  let start = name.lastIndexOf(' ', shared) + 1;
  while (start > 0 && !/[a-z]{2}/i.test(name.slice(start))) start = name.lastIndexOf(' ', start - 2) + 1;
  return start > 0 ? name.slice(start) : null;
}
