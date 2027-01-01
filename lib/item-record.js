/**
 * item-record.js: what the feature record says about a work item (COMP-V2-GAPS-WAVE-2, B-IT2).
 *
 * The scan keeps `record: { title, priority }` beside the item, read from the feature's own feature.json. The item's stored
 * `title` stays the code it was seeded with, or the name a person gave it: a person's own name always wins on screen.
 * A field nobody recorded is null, and the screen says so. Used by the server and by both screens.
 */
const MAX_TITLE = 120;

const text = (value) => (Number.isFinite(value) ? String(value) : typeof value === 'string' && value.trim() ? value.trim() : null);

/** A description as text, for reading. One stored before it had to be text is shown as it is written, so nothing is hidden. */
export function itemText(value) {
  if (typeof value === 'string') return value;
  return value === undefined || value === null ? '' : JSON.stringify(value);
}

/** The item with a description that can be read as text. The stored record is not touched. */
export function readableItem(item) {
  const held = item?.description;
  return held === undefined || held === null || typeof held === 'string' ? item : { ...item, description: itemText(held) };
}

/** Refuse a new description that is not text. */
export function refuseDescription(value) {
  if (value === undefined || value === null || typeof value === 'string') return;
  throw Object.assign(new Error('description must be a string'), { code: 'DescriptionNotText' });
}

/** The changes to take for `stored`: not text is refused, and the readable copy of an old description sent back is no change. */
export function checkedChanges(stored, updates) {
  refuseDescription(updates?.description);
  const held = stored?.description;
  if (updates?.description === undefined || typeof held === 'string' || updates.description !== itemText(held)) return updates;
  const { description: _echo, ...rest } = updates;
  return rest;
}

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

/**
 * Which wording of an item a pressure test was made for: a short mark over its title, type and description. It stays the same
 * while the item only moves through its statuses. Worked out by the server and by the page, so it uses no crypto module.
 */
export function itemRevision(item) {
  let mark = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(JSON.stringify([itemTitle(item), item?.type ?? null, item?.description || '']))) {
    mark = BigInt.asUintN(64, (mark ^ BigInt(byte)) * 0x100000001b3n);
  }
  return mark.toString(16).padStart(16, '0');
}

/** What is said of an item whose record and roadmap line are both gone, on the page and in a refusal. */
export const notHereWords = (code) => `${code} is not in this checkout: its record and its line in the roadmap are gone, for example after switching to another branch.`;

/** The same in the detail of the item: what becomes of it. */
export const NOT_HERE_KEPT = 'Its notes and links are kept, and it can be changed and started again when they are back.';

/** When a card predates its record, its notes and the feature description can be different. */
export function separateDescription(item, fields = item?.recordFields) {
  return !!item?.ownDescription && typeof fields?.description === 'string' && fields.description !== item.description;
}
