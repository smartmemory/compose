/**
 * routes.js: the mockup library and its reviews over HTTP (COMP-DESIGN-STUDIO-LITE).
 * Contract: docs/features/COMP-DESIGN-STUDIO-LITE/review-contract.json. Absent in remote mode, as the discussions are.
 */
import { DiscussionError } from '../../lib/discussion.js';
import { previewOf } from '../../lib/design-review/preview.js';
import { parseReview } from '../../lib/design-review/shapes.js';
import { readLibrary, readOverview, readPage, readPlace, saveReview } from '../../lib/design-review/store.js';
import { personName } from '../person-name.js';
import { requireSensitiveToken } from '../security.js';

const ROUTE = '/api/design-review';
const OTHER_PROJECT = 'This page shows another project. Open the project again.';

/** Every request names its project anew. An error without a status may hold a path, so it is not passed on. */
const forProject = (failed, answer) => (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.status(409).json({ error: OTHER_PROJECT });
  try {
    return res.json({ workspaceId: id, ...answer(root, req) });
  } catch (error) {
    const known = error instanceof DiscussionError;
    if (!known) console.warn(`[design-review] ${failed} ${error.message}`);
    return res.status(known ? error.status : 503).json({ error: known ? error.message : failed });
  }
};

/** The named fields of the address, each of them once and nothing else. */
function asked({ query }, ...names) {
  if (Object.keys(query).length !== names.length || !names.every((name) => typeof query[name] === 'string' && query[name])) throw new DiscussionError(400, 'This is not a question about mockups.');
  return names.map((name) => query[name]);
}

export function attachDesignReview(app, { remote = false } = {}) {
  if (remote) return;
  const unread = 'The mockups cannot be read right now.';

  app.get(ROUTE, forProject(unread, (root, req) => (Object.keys(req.query).length ? readLibrary(root, ...asked(req, 'feature')) : readOverview(root))));
  app.get(`${ROUTE}/return`, forProject(unread, (root, req) => readPlace(root, ...asked(req, 'id'))));
  app.get(`${ROUTE}/page`, forProject(unread, (root, req) => {
    const [mockup, revision] = asked(req, 'mockup', 'revision');
    return { revision, ...previewOf(readPage(root, mockup, revision), revision) };
  }));

  // By a person at this computer, with the desktop token only: a paired phone gets no right here.
  app.post(ROUTE, requireSensitiveToken, forProject('It is not known whether this was saved. Read the mockups again.', (root, req) => {
    const sent = parseReview(req.body);
    return { saved: true, id: saveReview(root, sent, personName(sent.by)) };
  }));
}
