/**
 * copies.js: the items of this roadmap that belong to another project, with the state that project gives itself.
 *
 * A parent roadmap can keep a copy of a child's item. The state of the copy is only what somebody noted earlier, so whoever
 * plans from it asks here. `status` null = the child did not confirm it: its folder is not known here, or its record is unclear.
 */
import { hash } from '../roadmap-journal.js';
import { childLinks } from './child-links.js';
import { bindRoadmaps, composedRoadmaps } from './composition.js';
import { membershipOf } from './membership.js';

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
    const nodes = bindRoadmaps(root, resolve);
    const { workspaces } = composedRoadmaps(nodes);
    const [parent] = workspaces;
    if (parent.unavailable) throw new Error(parent.unavailableReason);
    const sources = new Map(workspaces.map((item, i) => [item.id, { ...item, root: nodes[i].root }]));
    for (const [name, link] of childLinks(parent)) {
      if (link.ambiguous) {
        byName.set(name, { status: null, ambiguous: true });
        continue;
      }
      const { workspace, status, id } = link;
      const target = sources.get(workspace);
      const owner = id.includes(':') ? id.split(':')[0] : workspace;
      const sourceRevision = hash([target?.root, workspace, owner, id, target?.revision, target?.membershipRevision]);
      byName.set(name, { workspace, status, opened: !!target && !target.unavailable, sourceRevision });
    }
  }
  return (code) => {
    if (!byName) read();
    return byName.get(code) ?? undefined;
  };
}
