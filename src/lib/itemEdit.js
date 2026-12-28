/**
 * itemEdit.js: an edit of an item says what its fields were when the person began (`was`), so the server never writes it over
 * a change somebody else made meanwhile (server/item-clash.js). A refusal brings the item as it is now.
 */

/** What the fields of `patch` are in `item`; null for one that is not set. */
export function fieldsOf(item, patch) {
  const seen = Object.fromEntries(Object.keys(patch).map((key) => [key, item?.[key] ?? null]));
  if (item?.record && ['title', 'priority', 'description', 'group'].some(key => key in patch)) seen.record = item.record;
  if (item?.recordFields && ('description' in patch || 'group' in patch)) seen.recordFields = item.recordFields;
  return seen;
}

/** True when the server refused an edit because the item changed meanwhile. */
export const refusedForChange = (answer) => answer?.code === 'ItemChanged' && Boolean(answer.item?.id);
