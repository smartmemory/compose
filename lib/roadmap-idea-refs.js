/**
 * roadmap-idea-refs.js — the single ideas behind the groups the roadmap map counts (B-MI3).
 *
 * The map's side table (`idea-clusters.json`) names a group and says which block it belongs to. The ideas are the idea
 * store's own records, read through the same view as the Ideas page and never copied into the table. A group is found by
 * the idea ids its row lists, else by its number or name in Ideas. What matches nothing keeps its place in the answer
 * with a reason in plain words. Read-only: an idea file that was never converted is not converted by looking at the map.
 */
import { deriveId } from './discover-workspaces.js';
import { fluidProviderFor } from './fluid/factory.js';
import { ideaboxView } from './fluid/ideabox-view.js';

/** The table's builder reads a report whose group names stop at this many characters (default by this unit). */
const CUT_NAME = 90;

const REASON = {
  unreadable: 'The ideas could not be read.',
  noGroup: 'Ideas has no group with this name.',
  manyGroups: 'Ideas has several groups with this name.',
  noIdea: 'No idea with this number is recorded.',
};

/** The idea store of a project, by id and by group, or null when it cannot be read. */
async function readIdeas(root, warn) {
  if (!root) return null;
  try {
    const { ideas, killed, clusters } = await ideaboxView(await fluidProviderFor(root));
    return { ideas: [...ideas, ...killed], clusters };
  } catch (e) {
    warn(`WARNING roadmap screen: the ideas of ${root} cannot be read (${e.message}); groups show their counts only`);
    return null;
  }
}

const refOf = ({ id, title, status }) => ({ id, title, status });

/** The groups in Ideas a table row's name stands for: its number, its whole name, or a name cut off by the table. */
function groupsNamed(clusters, name) {
  const whole = clusters.filter((c) => c.handle === name || c.name === name);
  if (whole.length || typeof name !== 'string' || name.length < CUT_NAME) return whole;
  return clusters.filter((c) => c.name.startsWith(name));
}

function listedIdeas(store, ids) {
  const byId = new Map(store.ideas.map((idea) => [idea.id, idea]));
  return {
    refs: ids.filter((id) => byId.has(id)).map((id) => refOf(byId.get(id))),
    unmatched: ids.filter((id) => !byId.has(id)).map((id) => ({ id, reason: REASON.noIdea })),
  };
}

function groupIdeas(store, row) {
  const groups = groupsNamed(store.clusters, row.cluster);
  if (groups.length !== 1) return { refs: [], unmatched: [], reason: groups.length ? REASON.manyGroups : REASON.noGroup };
  const refs = store.ideas.filter((idea) => idea.clusterHandle === groups[0].handle).map(refOf);
  const moved = row.ideas !== null && row.ideas !== refs.length;
  return { refs, unmatched: [], ...(moved && { reason: `The map counted ${row.ideas}, Ideas holds ${refs.length} now.` }) };
}

/** `readBlockIdeas`' answer with each group's ideas: `refs`, `unmatched` and, where there is something to say, `reason`. */
export async function withIdeaRefs(block, { root, warn = console.warn }) {
  const store = await readIdeas(root, warn);
  return {
    ...block,
    ...(root && { workspace: deriveId({ root }).id }),
    clusters: block.clusters.map(({ listed, ...row }) => ({
      ...row,
      ...(!store ? { refs: [], unmatched: (listed ?? []).map((id) => ({ id, reason: REASON.unreadable })), reason: REASON.unreadable }
        : listed ? listedIdeas(store, listed) : groupIdeas(store, row)),
    })),
  };
}
