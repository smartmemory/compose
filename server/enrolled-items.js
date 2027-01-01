/**
 * enrolled-items.js: the work an enrolled project keeps in its shared roadmap, in the shape of a work item, for a list that
 * otherwise knows only the items of this workspace (the phone). Read for one answer and never stored: the roadmap stays the
 * one place where such a record is changed.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { recordOf } from '../lib/item-record.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { featureStatusToVisionStatus } from '../lib/status-projection.js';

/** Whether the records of this project left the feature folders. */
export const isEnrolled = (root) => existsSync(path.join(root, '.compose', 'roadmap-portfolio.json'));

/**
 * @returns {{ items: object[], why?: string, absent?: string[] }} `why` = the roadmap could not be read, which is not the same as
 *   an empty one. `absent` = listed projects whose roadmap folder does not exist: `items` is the rest, and true as it stands.
 */
export function enrolledItems(root) {
  if (!isEnrolled(root)) return { items: [] };
  let data;
  try {
    ({ data } = capture(root, { showAbsent: true }));
  } catch (error) {
    console.warn('[vision] WARNING: the enrolled roadmap could not be read, so its items are missing from the list:', error.message);
    return { items: [], why: error.message };
  }
  const groups = new Map((data.blocks ?? []).map((block) => [block.id, block.title]));
  const mine = (project) => !data.project || project === data.project;
  const absent = (data.portfolio?.projects ?? []).filter((one) => one.absent && mine(one.id)).map((one) => one.name);
  return { ...(absent.length && { absent }), items: data.features
    .filter((row) => mine(row.project) && (row.itemLevel ?? 'feature') === 'feature')
    .map((row) => ({
      id: `record:${row.id}`, type: 'feature', enrolled: true, featureCode: row.code ?? row.id, title: row.title || row.code || row.id,
      record: recordOf(row), status: featureStatusToVisionStatus(row.status) ?? String(row.status ?? 'planned').toLowerCase(),
      group: groups.get(row.parent) ?? '',
    })) };
}
