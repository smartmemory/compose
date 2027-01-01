/**
 * item-clash.js: an edit of an item may name what its fields were when it was begun (`was`). A field somebody else changed
 * since is not overwritten (A01-N7). A caller that names nothing, such as a program that reads and writes at once, is taken as before.
 */
import { isDeepStrictEqual } from 'node:util';
import { itemText } from '../lib/item-record.js';

const WORDS = {
  title: 'title', description: 'description', status: 'status', confidence: 'confidence', phase: 'phase', group: 'group',
  priority: 'priority', type: 'type', files: 'files', summary: 'summary', parentId: 'parent',
};
const plain = (value) => (value === undefined || value === '' ? null : value);
const same = (a, b) => isDeepStrictEqual(plain(a), plain(b));

/** The refusal for `updates` made from `updates.was`, or null. A field that already holds the wanted value is no clash. */
export function itemClash(item, updates) {
  const was = updates?.was;
  if (!item || !was || typeof was !== 'object') return null;
  // A description stored before it had to be text was shown as text, so that wording names it too.
  const holds = (key, value) => same(item[key], value) || (key === 'description' && same(itemText(item[key]), value));
  const changed = Object.keys(was).filter((key) => updates[key] !== undefined && !holds(key, was[key]) && !holds(key, updates[key]));
  if (changed.length === 0) return null;
  const names = changed.map((key) => WORDS[key] ?? 'details').join(' and the ');
  return {
    code: 'ItemChanged', changed, item,
    error: `The ${names} of this item changed after you started, so your change was not saved. Look at the item as it is now, then save again if you still want your change.`,
  };
}
