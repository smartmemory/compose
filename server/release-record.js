/**
 * release-record.js: the release record of the open project, and which version this server is (COMP-ROOM-REVIEW, B-RV; A11 G2).
 *
 *   GET /api/release-record   what happened to each recorded version, and the version that answers
 *                             ?destinations=1 adds each destination of a version on its own
 *
 * Contract: docs/features/COMP-ROOM-REVIEW/release-record-contract.json. Read only: a step is recorded by the command
 * `compose release` and by Compose itself. Absent in remote mode. A record that cannot be read answers 503, never an empty list.
 */
import { runningIdentity } from '../lib/release-identity.js';
import { recordHere } from '../lib/release-record.js';
import { readReleaseRecord } from '../lib/release-view.js';

const OTHER_PROJECT = 'This page shows another project. Open the project again.';
const UNREADABLE = 'The release record cannot be read right now.';

/** What /api/health adds on this computer. A remote client is not told which build answers. */
export function healthIdentity(remote, identity = runningIdentity) {
  if (remote) return {};
  const it = identity();
  return { running: it && { version: it.version, commit: it.commit, uncommitted: it.uncommitted, fingerprint: it.fingerprint } };
}

/** Notes at a start that this version answers here. A failure is said and never keeps the server from starting. */
export function noteServed(root, identity = runningIdentity) {
  try { recordHere(root, 'served', identity(), { by: 'Compose at its start' }); } catch (error) {
    console.warn(`[releases] WARNING: this start is missing in the release record: ${error.message}`);
  }
}

export function attachReleaseRecord(app, { remote = false, identity = runningIdentity } = {}) {
  if (remote) return;
  app.get('/api/release-record', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const { root, id } = req.workspace ?? {};
    if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.status(409).json({ error: OTHER_PROJECT });
    const destinations = req.query.destinations === '1';
    try { return res.json({ workspaceId: id, ...readReleaseRecord(root, { running: identity(), workspace: id, destinations }) }); } catch (error) {
      if (error.code === 'WORKSPACE_CHANGED') return res.status(409).json({ error: OTHER_PROJECT });
      console.warn(`[releases] ${UNREADABLE} ${error.message}`);
      return res.status(503).json({ unavailable: true, error: UNREADABLE });
    }
  });
}
