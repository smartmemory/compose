/**
 * initiative-paths-copies.js (COMP-INITIATIVE-PATHS): whose record counts for an item that belongs to another project.
 *
 * A parent roadmap can keep a copy of a child's item, and its membership file says so. The status of the copy is only what
 * somebody noted earlier: the child's own record is used when the child is one of the sources, else the copy is not confirmed.
 */
import { deriveId } from './discover-workspaces.js';
import { membershipOf } from './roadmap-reader/membership.js';

const short = (code) => code.slice(code.indexOf(':') + 1);
const idOf = (root) => { try { return deriveId({ root }).id; } catch { return null; } };

/**
 * Settle the copies in `records` (code -> the record used, with `_sourceAt`) and `copies` (code -> its sources, the used one
 * first). `read` = every source as read, {root, recs}. A copy nobody confirmed gets `_unconfirmed` = the project it belongs to.
 */
export function settleCopies({ read, records, copies, labels, warn }) {
  let ids;
  for (const [at, { root }] of read.entries()) {
    if (!root) continue;
    let member;
    try { member = membershipOf(root); } catch (e) {
      console.warn('[initiative-paths] membership of ' + root + ' unreadable: ' + (e?.message ?? e));
      warn.add(labels[at], 'the list of its child projects could not be read', 'A status copied from a child project is not recognised as a copy.');
      continue;
    }
    for (const { id, links } of member?.workspaces ?? []) {
      for (const code of (links ?? []).map(short)) {
        const copy = records.get(code);
        if (copy?._sourceAt !== at) continue;
        ids ??= read.map((r) => (r.root ? idOf(r.root) : null));
        const child = ids.findIndex((x, i) => x === id && i !== at && read[i].recs.has(code));
        if (child < 0) { copy._unconfirmed = id; continue; }
        const own = read[child].recs.get(code);
        own._sourceAt = child;
        records.set(code, own);
        copies.set(code, [child, ...copies.get(code).filter((x) => x !== child)]);
      }
    }
  }
}
