/**
 * copies.js: the items of this roadmap that belong to another project, with the state that project gives itself.
 *
 * A parent roadmap can keep a copy of a child's item. The state of the copy is only what somebody noted earlier, so whoever
 * plans from it asks here. `status` null = the child did not confirm it: its folder is not known here, or its record is unclear.
 */
import { bindRoadmaps, composedRoadmaps } from './composition.js';
import { membershipOf } from './membership.js';

const short = (code) => code.slice(code.indexOf(':') + 1);

/**
 * A lookup `(code) => { workspace, status, opened } | undefined`; undefined = the item is this project's own. The children are
 * read at the first question, so a roadmap without links reads nothing more than before.
 * @param {string} root
 * @param {(id: string) => { root: string } | null | undefined} [resolve] - the projects open on this server
 */
export function copiesOf(root, resolve = () => null) {
  let byName;
  function read() {
    byName = new Map();
    if (!membershipOf(root)?.workspaces.some((w) => w.links?.length)) return;
    const { workspaces } = composedRoadmaps(bindRoadmaps(root, resolve));
    const [parent] = workspaces;
    if (parent.unavailable) throw new Error(parent.unavailableReason);
    const closed = new Set(workspaces.filter((w) => w.unavailable).map((w) => w.id));
    for (const { workspace, status, code, id, copy } of parent.links) {
      const found = { workspace, status, opened: !closed.has(workspace) };
      for (const name of new Set([code, id, copy].filter(Boolean))) byName.set(name, found);
      const plain = short(code), other = byName.get(plain);
      // Two projects with the same short code: nobody can say which one is meant.
      byName.set(plain, other && other.workspace !== workspace ? { ...other, status: null } : found);
    }
  }
  return (code) => {
    if (!byName) read();
    return byName.get(code) ?? undefined;
  };
}
