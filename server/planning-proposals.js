import { realpathSync } from 'node:fs';
import { deriveId } from '../lib/discover-workspaces.js';
import { DiscussionError } from '../lib/discussion.js';
import { proposalList, readProposal, saveProposal } from '../lib/planning-proposals.js';
import { bindRoadmaps } from '../lib/roadmap-reader/composition.js';
import { personName } from './person-name.js';
import { run } from './roadmap-cuts.js';
import { requireSensitiveToken } from './security.js';

// Rebuild the G1 reading from the server's own bindings. A client supplies
// a revision to compare, never a graph, a path or a portfolio registry.
async function fresh(app, root) {
  const sources = app.locals?.proposalSources;
  if (!sources || sources.sourceConfigFailed)
    throw new DiscussionError(409, 'The roadmap source is unavailable. Check the local portfolio before saving.');
  const physical = realpathSync(root);
  const bind = () => {
    const family = bindRoadmaps(root, sources.resolveKnownWorkspace);
    return family.length ? family : [{ id: deriveId({ root }).id, root: physical, openedAs: root }];
  };
  const composition = bind();
  const result = await run({ composition });
  if (realpathSync(root) !== physical || JSON.stringify(composition) !== JSON.stringify(bind()))
    throw new DiscussionError(409, 'Roadmap membership changed. Reload and review the proposal.');
  return result;
}

export function attachProposals(app, forProject, uncertain) {
  const path = '/api/research/proposals';
  const missing = 'The proposals cannot be read right now.';
  app.get(path, forProject(missing, (root, req) => proposalList(root, req.query)));
  app.get(path + '/:id', forProject(missing, async (root, req) => {
    const record = readProposal(root, req.params.id, req.query);
    // Keep portfolio scans and Git history off the UI event loop. A source
    // failure must not hide the verified draft or a lost save's receipt.
    const { id, selected, current, aside } = record;
    // Keep editable proposal content alongside its source. Filing status
    // contains only the verified receipts, outstanding projects and holds.
    const { remaining, ...filing } = await run({ root, workspace: req.workspace.id, filing: { id, selected, current, aside } })
      .catch(() => ({ hold: 'The filing records could not be read. Reload before continuing.' }));
    return { ...record, filing, ...(remaining && { remaining }) };
  }));
  app.post(path, requireSensitiveToken, forProject(uncertain, (root, req) =>
    saveProposal(root, req.body, personName(), () => fresh(req.app, root))));
}
