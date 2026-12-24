/**
 * item-now.js: what the feature's record says about a work item now, read for one answer and never stored.
 * The real title, the priority and the version the work stands at (server/work-version.js) with `record`, the hash of the
 * record itself. An item without a feature has none. Read by the item's detail and by its discussions.
 */
import path from 'node:path';
import { itemCode, itemPriority, itemTitle, recordOf } from '../lib/item-record.js';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { gateFile } from './gate-review.js';
import { workVersion } from './work-version.js';

export function itemNow(root, item) {
  const code = itemCode(item);
  if (!code) return { version: null };
  const file = gateFile(root, path.relative(root, path.join(resolveFeaturesPathFromConfig(root), path.basename(code), 'feature.json')));
  let { record } = item;
  if (file?.state === 'missing') record = null;
  else if (file?.state === 'read') {
    try { record = recordOf(JSON.parse(file.text)); }
    catch (err) { console.warn(`[vision] The record of ${code} could not be read, its last known title is shown: ${err.message}`); }
  }
  const now = { ...item, record };
  return { record, title: itemTitle(now), priority: itemPriority(now), version: { ...workVersion(root, code), record: file?.hash ?? null } };
}
