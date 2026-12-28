/**
 * copies.js: the items of this roadmap that belong to another project, with the state that project gives itself.
 *
 * A parent roadmap can keep a copy of a child's item. The state of the copy is only what somebody noted earlier, so whoever
 * plans from it asks here. `status` null = the child did not confirm it: its folder is not known here, or its record is unclear.
 */
import { basename } from 'node:path';
import { bindRoadmaps, composedRoadmaps, namedBy } from './composition.js';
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
    const nodes = bindRoadmaps(root, resolve);
    const { workspaces } = composedRoadmaps(nodes);
    const [parent] = workspaces;
    if (parent.unavailable) throw new Error(parent.unavailableReason);
    const closed = new Set(workspaces.filter((w) => w.unavailable).map((w) => w.id));
    const remember = (name, entry) => {
      const other = byName.get(name);
      byName.set(name, other && other.workspace !== entry.workspace ? { ...other, status: null } : entry);
    };
    for (const { workspace, status, code, id, copy } of parent.links) {
      const found = { workspace, status, opened: !closed.has(workspace) };
      // Bind a project-qualified request only to the project that actually
      // supplied the member record. A workspace alias is not a project id.
      const target = workspaces.find(item => item.id === workspace);
      const child = nodes.find(item => item.id === workspace);
      const row = target && namedBy([...target.rows, ...target.references], code);
      const owner = row?.project ?? (row?.id.includes(':') ? row.id.split(':')[0] : child?.root && basename(child.root));
      const actual = owner && row && owner + ':' + short(row.id);
      const confirmed = code.includes(':') && code !== actual ? { ...found, status: null } : found;
      if (actual) remember(actual, confirmed);
      for (const name of new Set([code, id, copy, short(code)].filter(Boolean))) {
        remember(name, name.includes(':') && name !== actual ? { ...found, status: null } : confirmed);
      }
    }
  }
  return (code) => {
    if (!byName) read();
    return byName.get(code) ?? undefined;
  };
}
