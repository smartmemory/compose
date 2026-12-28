/**
 * discussions.js: the discussions of an idea or a work item (COMP-ROOM-IDEAS, row B-DI).
 * Contract: docs/features/COMP-ROOM-IDEAS/discussion-contract.json. Absent in remote mode (server/vision-server.js).
 *
 * 1. Guards: the open project, plain errors
 * 2. The record and its version now
 * 3. The routes: attachDiscussions
 */
import { changeDiscussion, DiscussionError, discussionSubject, ideaVersion, itemVersion, parseChange, readDiscussions, startDiscussion, versionMark } from '../lib/discussion.js';
import { ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { itemCode } from '../lib/item-record.js';
import { loadConfig } from './ideabox-routes.js';
import { itemNow } from './item-now.js';
import { personName } from './person-name.js';
import { requireSensitiveToken } from './security.js';
import { workVersion } from './work-version.js';

const ROUTE = '/api/discussions';

// ---- 1. Guards -----------------------------------------------------------------------------------------------------------
const OTHER_PROJECT = 'This page shows another project. Open the project again.';

/** Runs `answer(root, req)` for the open project. An error without a status may hold a path, so it is not passed on. */
const forProject = (failed, answer) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.status(409).json({ error: OTHER_PROJECT });
  try {
    const body = await answer(root, req);
    if (!res.destroyed) res.json({ workspaceId: id, ...body });
  } catch (error) {
    const known = error instanceof DiscussionError;
    if (!known) console.warn(`[discussions] ${failed} ${error.message}`);
    if (!res.destroyed) res.status(known ? error.status : 503).json({ error: known ? error.message : failed });
  }
};

// ---- 2. The record and its version now -------------------------------------------------------------------------------------
const NO_RECORD = 'What this is about is not in this project.';

async function recordNow(root, store, { kind, id }) {
  if (kind === 'idea') {
    const { provider } = await ideaboxContext(root, { config: loadConfig(root) ?? {}, origin: 'ui:ideabox' });
    const idea = await provider.getRecord(id);
    if (idea?.kind !== 'idea') throw new DiscussionError(404, NO_RECORD);
    return { version: ideaVersion(idea, workVersion(root, null)), feature: null };
  }
  const item = store.getState().items.find((row) => row.id === id);
  if (!item) throw new DiscussionError(404, NO_RECORD);
  const now = itemNow(root, item);
  return { version: itemVersion({ ...item, record: now.record ?? item.record }, now.version ?? workVersion(root, null)), feature: itemCode(item) };
}

function subjectOf({ query }) {
  const { kind, id } = query;
  if (Object.keys(query).length !== 2 || !['idea', 'item'].includes(kind) || typeof id !== 'string' || !id) throw new DiscussionError(400, 'This is not a question about discussions.');
  return { kind, id };
}

// ---- 3. The routes --------------------------------------------------------------------------------------------------------
export function attachDiscussions(app, { store, remote = false }) {
  if (remote) return;

  app.get(ROUTE, forProject('The discussions cannot be read right now.', async (root, req) => {
    const subject = subjectOf(req);
    const { version } = await recordNow(root, store, subject);
    return { subject, version, mark: versionMark(version), discussions: readDiscussions(root, subject, version) };
  }));

  // By a person at this computer, with the desktop token only: a paired phone gets no right here.
  app.post(ROUTE, requireSensitiveToken, forProject('It is not known whether this was saved. Read the discussions again.', async (root, req) => {
    const sent = parseChange(req.body);
    const subject = sent.action === 'open' ? sent.subject : discussionSubject(root, sent.id);
    if (!subject) throw new DiscussionError(409, 'This discussion is not there any more. Read it again.');
    const now = await recordNow(root, store, subject);
    const by = personName(sent.by);
    return { saved: true, id: sent.action === 'open' ? startDiscussion(root, sent, now, by) : changeDiscussion(root, sent, now, by) };
  }));
}
