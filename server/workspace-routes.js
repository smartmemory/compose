/**
 * workspace-routes.js — boot-deterministic workspace identity endpoint.
 *
 * Mounts GET /api/workspace, returning the workspace resolved at boot time.
 * No descendant discovery, no ambiguity check, no resolveWorkspace() call —
 * this is the bootstrap endpoint the frontend hits BEFORE it has a workspace
 * id to send (per design SD-2 of COMP-WORKSPACE-HTTP).
 *
 * Response shape: { id, root, source: 'boot', served? }
 *   - id    — string, derived via deriveId({ root }).id
 *   - root  — absolute path of the boot target
 *   - source — always 'boot' for this endpoint
 *   - served — only for a page that belongs to another workspace (X-Compose-Workspace-Id): whether that one is still open
 *              here, so whether the page can still read and save
 */
import { getTargetRoot } from './project-root.js';
import { deriveId } from '../lib/discover-workspaces.js';

export function attachWorkspaceRoutes(app, { serves = () => false } = {}) {
  app.get('/api/workspace', (req, res) => {
    const root = getTargetRoot();
    // deriveId returns { id, root, configPath } — destructure the id only.
    // The route deliberately does NOT leak configPath to the client.
    const { id } = deriveId({ root });
    const own = req.headers['x-compose-workspace-id'];
    let served;
    if (own && own !== id) { try { served = serves(own); } catch { served = false; } }
    res.json({ id, root, source: 'boot', served });
  });
}
