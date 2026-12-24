// The disposable project of the discussions, with a second idea, one user observation and the real research route over it.
import { discussionProject, serve as serveDiscussions, TOKEN } from './discussion-project.js';
import { interview } from './observation-project.js';
import { addIdea } from '../../lib/fluid/ideabox-ops.js';
import { parseObservation, saveObservation } from '../../lib/product-observation.js';
import { attachResearch } from '../../server/research.js';

export { mark, TOKEN } from './discussion-project.js';
export { INTERVIEW } from './observation-project.js';

export async function researchProject() {
  const project = await discussionProject();
  await addIdea(await project.context(), { title: 'Mail the open rows', body: 'Every morning' });
  const second = (await (await project.context()).provider.listRecords({ kind: 'idea' })).map((idea) => idea.handle).find((handle) => handle !== project.idea.id);
  const { source: _none, ...seen } = interview();
  return Object.assign(project, { ideas: [project.idea.id, second], observation: saveObservation(project.root, parseObservation(seen)) });
}

export async function serve(project, { remote = false, extra } = {}) {
  const sent = [];
  const host = await serveDiscussions(project, { remote, extra(app) { attachResearch(app, { remote, broadcastMessage: (message) => sent.push(message) }); extra?.(app); } });
  const call = async (path, options) => {
    const response = await fetch(host.origin + '/api/research' + path, options);
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return Object.assign(host, { sent,
    get: (path = '', id = project.id) => call(path, { headers: { 'X-Compose-Workspace-Id': id } }),
    post: (path, body, { id = project.id, token = TOKEN } = {}) => call(path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, ...(token && { 'x-compose-token': token }) }, body: JSON.stringify(body) }) });
}
