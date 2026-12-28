/**
 * What a person reads as the status of a roadmap record. A build that failed puts its record back to planned (it can be started
 * again) and says "blocked" on the item. So a planned record whose item says more is shown with the word of the item, never as
 * "Not started". "killed" is there for a feature a person killed: a build turned down at an approval leaves its item planned. What may be started or planned goes on reading `status`. No file access here: the page uses it too.
 */
import { itemCode } from './item-record.js';

const SAYS_MORE = new Set(['in_progress', 'review', 'blocked', 'killed']);

export const shownStatus = (recorded, itemStatus) =>
  recorded === 'PLANNED' && SAYS_MORE.has(itemStatus) ? itemStatus.toUpperCase() : recorded;

export const statusesByCode = (items) => new Map(items.filter(itemCode).map((item) => [itemCode(item), item.status]));

/**
 * The status of the item of a record, or undefined. `project`: the one of the roadmap that is this workspace, null when it holds
 * several. Two projects can use one code, so a record of another project is found by its full id only.
 */
export const itemStatusIn = (statuses, project) => (row) => {
  const foreign = project !== undefined && row.project && row.project !== project;
  return statuses.get(foreign ? row.canonicalId ?? row.id : row.code ?? row.canonicalId ?? row.id);
};

/** The rows with `shown` where that differs from their status. The same array when nothing changes, so a page does not read again. */
export function withShown(rows, itemStatus) {
  const next = rows.map((row) => {
    const shown = shownStatus(row.status, itemStatus(row));
    if (shown === (row.shown ?? row.status)) return row;
    const { shown: _before, ...bare } = row;
    return shown === row.status ? bare : { ...bare, shown };
  });
  return next.some((row, i) => row !== rows[i]) ? next : rows;
}
