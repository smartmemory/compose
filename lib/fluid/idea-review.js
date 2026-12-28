import Ajv from 'ajv';
import { deriveId } from '../discover-workspaces.js';
import { reviewSchema } from './idea-review-schema.js';
import {
  addDiscussion, updateIdea, killIdea, resurrectIdea, setAsideIdea, reopenIdea,
  duplicateIdea, notDuplicateIdea, IdeaboxConflict, IdeaboxInvalid, IdeaboxNotFound, IdeaboxRenderFailed,
} from './ideabox-ops.js';
import { toClientIdeaWith } from './ideabox-view.js';

const validate = new Ajv().compile(reviewSchema);
const keys = { kill: ['revision', 'reason'], resurrect: ['revision'], 'set-aside': ['revision', 'reason'], reopen: ['revision'],
  duplicate: ['revision', 'of'], 'not-duplicate': ['revision'], read: [], edit: ['fields', 'revision'], discuss: ['requestKey', 'author', 'text'] };

export async function reviewIdea(ctx, args) {
  if (!validate(args)) {
    const error = validate.errors[0];
    throw new IdeaboxInvalid(`Check the idea request. ${error.instancePath} ${error.message}`, 'idea');
  }
  const { id, workspace, action, requestKey } = args;
  const required = keys[action];
  if (Object.keys(args).length !== 3 + required.length || !required.every(k => Object.hasOwn(args, k) && args[k] !== undefined))
    throw new IdeaboxInvalid(`Use only the fields required for ${action}.`, 'action');
  if (workspace !== deriveId({ root: ctx.cwd }).id)
    throw new IdeaboxConflict('Workspace changed. Reopen the original project.');

  if (action === 'read') {
    const current = await ctx.provider.getRecord(id);
    if (current?.kind !== 'idea') throw new IdeaboxNotFound(id);
    return toClientIdeaWith(ctx.provider, current);
  }
  try {
    return await saveReview(ctx, args);
  } catch (error) {
    if (!(error instanceof IdeaboxRenderFailed)) throw error;
    return {
      id, ...(requestKey && { requestKey }),
      projectionStale: true, warning: 'Saved. Refresh the Ideabox projection.',
    };
  }
}

const lifecycle = {
  kill: (ctx, { id, reason, revision }) => killIdea(ctx, id, reason, revision),
  resurrect: (ctx, { id, revision }) => resurrectIdea(ctx, id, revision),
  'set-aside': (ctx, { id, reason, revision }) => setAsideIdea(ctx, id, reason, revision),
  reopen: (ctx, { id, revision }) => reopenIdea(ctx, id, revision),
  duplicate: (ctx, { id, of, revision }) => duplicateIdea(ctx, id, of, revision),
  'not-duplicate': (ctx, { id, revision }) => notDuplicateIdea(ctx, id, revision),
};

async function saveReview(ctx, { action, id, fields, revision, workspace, requestKey, author, text, reason, of }) {
  if (Object.hasOwn(lifecycle, action)) {
    const { record } = await lifecycle[action](ctx, { id, reason, of, revision });
    return toClientIdeaWith(ctx.provider, record);
  }
  const { record, replayed } = action === 'edit'
    ? await updateIdea(ctx, id, { ...fields, workspace, revision })
    : await addDiscussion(ctx, id, { workspace, requestKey, author, text });
  const idea = await toClientIdeaWith(ctx.provider, record);
  return action === 'edit' ? idea : { ...idea, requestKey, replayed };
}
