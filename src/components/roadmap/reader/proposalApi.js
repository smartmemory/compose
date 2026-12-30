import { wsFetch } from '../../../lib/wsFetch.js';

export const proposals = '/api/research/proposals';
export const workName = id => id ? [id.workspace, id.project, id.work].join('/') : '';
export const address = (proposal, proposalRevision = '', against = '', draft = '') =>
  ({ tab: 'drafts', proposal, proposalRevision, against, draft, forecast: '' });
export function readPath({ proposal, proposalRevision, against, draft }) {
  if (proposal === 'list') return proposals;
  if (proposal === 'new') return draft ? proposals + '?draft=' + encodeURIComponent(draft) : null;
  if (!/^discussion:[a-f0-9-]{36}$/i.test(proposal)) return null;
  const params = new URLSearchParams();
  if (proposalRevision) params.set('revision', proposalRevision);
  if (against) params.set('against', against);
  return proposals + '/' + encodeURIComponent(proposal) + '?' + params;
}

async function read(workspace, path) {
  const response = await wsFetch(path, { headers: { 'X-Compose-Workspace-Id': workspace } });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw Error(data?.error ?? 'Could not read the selected source.');
  return data;
}

export async function freshGraph(workspace) {
  const data = await read(workspace, '/api/roadmap/reader');
  const graph = await read(workspace, '/api/roadmap/reader/plan?cut=' + encodeURIComponent(data.cut));
  return graph;
}

export async function filingStatus(workspace, id, revision) {
  const current = await read(workspace, readPath(address(id, revision)));
  if (current.workspaceId !== workspace || current.id !== id || current.selected?.revision !== revision ||
      current.current !== revision || current.aside || !current.filing)
    throw Error('The proposal changed. Check the current revision and its receipts.');
  return { filing: current.filing, remaining: current.remaining };
}

async function comparison(workspace, id, against) {
  const latest = await read(workspace, readPath(address(id, '', against)));
  if (latest.workspaceId !== workspace || latest.id !== id || !latest.current ||
      latest.current !== latest.selected?.revision || latest.comparison?.against !== against || !latest.comparison?.content)
    throw Error('The latest proposal could not be verified. Your draft is still here.');
  return latest;
}

// A reload after merging restores the draft, never the review checkbox.
// If no one has saved since, show the same comparison again. Otherwise
// merge against the revision whose unchanged fields the editor inherited.
export async function latestProposal(workspace, id, base, reviewAgainst) {
  const latest = await comparison(workspace, id, base);
  if (latest.current !== base || !reviewAgainst || latest.aside) return latest;
  const prior = await comparison(workspace, id, reviewAgainst);
  if (prior.current !== base) throw Error('Another revision arrived. Compare the latest revision again.');
  return prior;
}

export async function save(workspace, command, recover) {
  const id = command.id ?? 'discussion:' + command.request;
  const headers = { 'X-Compose-Workspace-Id': workspace };
  if (recover) {
    const answer = await read(workspace, proposals + '/' + encodeURIComponent(id) + '?request=' + command.request);
    if (answer.workspaceId !== workspace || answer.id !== id || answer.selected?.mark !== command.request)
      throw Error('The saved revision could not be verified.');
    return address(id, answer.selected.revision, command.of);
  }
  const response = await wsFetch(proposals, {
    headers: { ...headers, 'Content-Type': 'application/json' }, method: 'POST', body: JSON.stringify(command),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok && response.status < 500) throw Object.assign(Error(body?.error ?? 'This proposal could not be saved.'),
    { notSubmitted: true, conflict: response.status === 409 });
  if (!response.ok || body?.workspaceId !== workspace || body.id !== id || body.request !== command.request || !body.revision)
    throw Error('The save was not confirmed. Check the saved revision before trying again.');
  return address(id, body.revision, command.of);
}
