/**
 * item-now.js: what the feature's record says about a work item now, read for one answer and never stored.
 * The real title, the priority and the version the work stands at (server/work-version.js) with `record`, the hash of the
 * record itself. An enrolled project keeps its records in its shared roadmap, not in the feature folders. An item without a feature has none. Read by the item's detail and by its discussions.
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { itemPlaces } from '../lib/item-place.js';
import { itemCode, itemPriority, itemTitle, recordOf } from '../lib/item-record.js';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { enrolledFeatures, sharedName } from '../lib/roadmap-reader/enrolled-feature.js';
import { gateFile } from './gate-review.js';
import { workVersion } from './work-version.js';
import { recordFieldsOf } from './item-sources.js';

/**
 * The stored record of a feature and `hash`, the revision everything names it by (an item's detail, the start of a design).
 * No `record`: there is none. `why`: there is one that could not be read, or nobody can tell which one is meant.
 */
export function storedRecord(root, code) {
  const roadmap = enrolledFeatures(root), row = roadmap.byCode.get(code);
  const ofRow = () => ({ record: recordOf(row), status: row.status ?? null, hash: createHash('sha256').update(JSON.stringify(row)).digest('hex') });
  const why = roadmap.fault ?? (roadmap.shared.has(code) ? sharedName(code, roadmap.shared.get(code)) : null);
  if (roadmap.enrolled) return row ? ofRow() : { hash: null, ...(why && { why }) };
  const file = gateFile(root, path.relative(root, path.join(resolveFeaturesPathFromConfig(root), path.basename(code), 'feature.json')));
  // One roadmap over several projects that are not enrolled keeps the records in the folders of those projects.
  if (file?.state === 'missing') return row ? ofRow() : { hash: null, ...(why && { why }) };
  if (file?.state !== 'read') return { hash: null, why: 'its file could not be read' };
  try {
    const spec = JSON.parse(file.text);
    return { record: recordOf(spec), fields: recordFieldsOf(spec), status: spec?.status ?? null, hash: file.hash };
  }
  catch (err) { return { hash: file.hash, why: err.message }; }
}

export function itemNow(root, item) {
  const code = itemCode(item);
  if (!code) return { version: null };
  const stored = storedRecord(root, code);
  if (stored.why) console.warn(`[vision] The record of ${code} could not be read, its last known title is shown: ${stored.why}`);
  // An item that is not in this checkout keeps its last known title and priority, and says where it is.
  const notHere = !stored.why && !stored.record && itemPlaces(root)(item, code)?.at === 'gone';
  const record = stored.why || notHere ? item.record : stored.record ?? null;
  // The status of the item can say more than the one of its record, so a page that shows one can name the other.
  return {
    ...(notHere && { notHere }), record, recordStatus: stored.status ?? null, title: itemTitle({ ...item, record }), priority: itemPriority({ ...item, record }), version: { ...workVersion(root, code), record: stored.hash },
  };
}
