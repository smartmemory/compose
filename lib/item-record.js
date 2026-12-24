/**
 * item-record.js: what the feature record says about a work item (COMP-V2-GAPS-WAVE-2, B-IT2).
 *
 * The scan keeps `record: { title, priority }` beside the item, read from the feature's own feature.json. The item's stored
 * `title` stays the code it was seeded with, or the name a person gave it: a person's own name always wins on screen.
 * A field nobody recorded is null, and the screen says so. Used by the server and by both screens.
 */
const MAX_TITLE = 120;

const text = (value) => (Number.isFinite(value) ? String(value) : typeof value === 'string' && value.trim() ? value.trim() : null);

/** A long description is shortened to its first sentence, so a heading stays a heading. */
function heading(value) {
  const line = text(value)?.replace(/\s+/g, ' ');
  if (!line || line.length <= MAX_TITLE) return line ?? null;
  const first = line.match(/^(.+?[.!?])\s/)?.[1] ?? line;
  return first.length <= MAX_TITLE ? first : `${first.slice(0, MAX_TITLE - 1).trimEnd()}…`;
}

/** The record has no `title` field of its own: `compose roadmap file --title` writes the title into `description`. */
export function recordOf(spec) {
  if (!spec || typeof spec !== 'object') return null;
  return { title: heading(spec.title) ?? heading(spec.description), priority: text(spec.priority) };
}

export const itemCode = (item) => item?.lifecycle?.featureCode || item?.featureCode || null;

/** The words to show for an item. */
export function itemTitle(item) {
  const own = text(item?.title);
  return own && own !== itemCode(item) ? own : text(item?.record?.title) ?? own;
}

/** The feature code when the title says something else, to be shown beside it. */
export const codeBeside = (item) => {
  const code = itemCode(item);
  return code && code !== itemTitle(item) ? code : null;
};

/** The record's own priority first, then the one the item carries (design.md, or set by hand). null when none was recorded. */
export const itemPriority = (item) => text(item?.record?.priority) ?? text(item?.priority);
