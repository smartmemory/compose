// The groups a history can be filtered by, one rule for the page and for the server: the blocks of the roadmap and the
// initiatives its records name. An enrolled roadmap has blocks of its old text and initiatives in its records (F-16).

export const itemsById = ({ features, references = [] }) => new Map([...features, ...references].map((row) => [row.id, row]));

/** `source` = {blocks, byId}. Blocks first, then every initiative that is not a block itself. */
export function groupsOf({ blocks, byId }) {
  const known = new Set(blocks.map((b) => b.id));
  const initiatives = [...byId.values()].filter((row) => row.itemLevel === 'initiative' && !known.has(row.id));
  return [...blocks, ...initiatives].map(({ id, title }) => ({ id, title }));
}

/** Is this change of the history about work in `group`? Work that has left the roadmap keeps the group its last plan gave it. */
export function inGroup({ blocks, byId }, group, { id, before, after }) {
  if (id === group) return true;
  const now = byId.get(id);
  const last = after ?? before;
  if (now ? now.parent === group : id.startsWith(group + ':')) return true;
  if (!now && last?.phase && [group, blocks.find((b) => b.id === group)?.title].includes(last.phase)) return true;
  const seen = new Set();
  for (let up = now ? now.itemParent : last?.parent; up && !seen.has(up); up = byId.get(up)?.itemParent) {
    if (up === group) return true;
    seen.add(up);
  }
  return false;
}

/**
 * One name for an item or a group of a member project, in the history of its parent: "<project>/<id>". Ids never hold a "/",
 * so the same id in two projects stays two things. The parent's own ids stay as they are.
 */
export const memberRef = (project, id) => project + '/' + id;
export const localRef = (project, ref) => (ref.startsWith(project + '/') ? ref.slice(project.length + 1) : null);

const member = (id) => id.slice(0, id.indexOf('/') + 1);
const short = (id) => id.slice(Math.max(id.indexOf(':'), id.indexOf('/')) + 1);
const named = (id) => id.slice(member(id).length).includes(':');
/**
 * Every row that `code` can mean: the short code is the same and not both name a project. In the history of a parent a row
 * can also belong to a member: a code that names no member means the item in each of them (C9-G04-5).
 */
export const sameShort = (rows, code) => rows.filter((r) =>
  short(r.id) === short(code) && (!named(r.id) || !named(code)) && (!member(code) || member(code) === member(r.id)));
