import { addIdea, IdeaboxInvalid, IdeaboxRenderFailed } from './ideabox-ops.js';
import { toClientIdeaWith } from './ideabox-view.js';

const fields = new Set(['requestKey', 'workspace', 'title', 'description', 'source', 'tags', 'cluster', 'author', 'uncertainty']);

// Keyed API and MCP requests share the same payload and receipt. Callers on
// the old API may still submit an unkeyed idea without retry guarantees.
export async function submitIdea(ctx, args, { allowLegacy = false } = {}) {
  const { requestKey, workspace, title, description, source, tags, cluster, author, uncertainty } = args;
  if (!allowLegacy || requestKey !== undefined) {
    if (!requestKey || !workspace || Object.keys(args).some(k => !fields.has(k)))
      throw new IdeaboxInvalid('Provide a request key, workspace and only supported capture fields.', 'requestKey');
  }
  try {
    const { record, replayed } = await addIdea(ctx, {
      requestKey, workspace, title, body: description, source, tags, cluster, author, uncertainty,
    });
    const idea = await toClientIdeaWith(ctx.provider, record);
    return { ...idea, ...(requestKey && { requestKey, replayed }) };
  } catch (error) {
    if (!allowLegacy && error instanceof IdeaboxRenderFailed) {
      return { id: error.record.handle, requestKey, projectionStale: true, warning: 'Saved. Refresh the Ideabox projection.' };
    }
    throw error;
  }
}
