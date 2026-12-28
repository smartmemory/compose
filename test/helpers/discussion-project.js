// A disposable project with one idea, one work item with a waiting gate, and the real discussion route over it.
import { once } from 'node:events';
import express from 'express';
import { observationProject, TOKEN } from './observation-project.js';
import { addIdea, ideaboxContext } from '../../lib/fluid/ideabox-ops.js';
import { VisionStore } from '../../server/vision-store.js';
import { attachDiscussions } from '../../server/discussions.js';

export { mark, TOKEN } from './observation-project.js';

export async function discussionProject() {
  const project = observationProject();
  const context = () => ideaboxContext(project.root, { config: {}, origin: 'ui:ideabox' });
  await addIdea(await context(), { title: 'Export the open rows', body: 'As a file with a heading' });
  const idea = (await (await context()).provider.listRecords({ kind: 'idea' }))[0].handle;
  const store = new VisionStore(project.dataDir);
  const item = store.createItem({ type: 'feature', title: 'RD-4', description: 'Export', featureCode: 'RD-4' }).id;
  store.updateLifecycle(item, { currentPhase: 'blueprint', featureCode: 'RD-4', startedAt: '2026-12-20T10:00:00.000Z' });
  store.createGate({ id: 'gate-1', itemId: item, fromPhase: 'blueprint', toPhase: 'plan', status: 'pending', createdAt: '2026-12-20T10:00:00.000Z' });
  return Object.assign(project, { context, idea: { kind: 'idea', id: idea }, item: { kind: 'item', id: item } });
}

export async function serve(project, { remote = false, extra } = {}) {
  const host = { workspace: { root: project.root, id: project.id }, store: new VisionStore(project.dataDir) };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workspace = host.workspace; next(); });
  attachDiscussions(app, { store: host.store, remote });
  extra?.(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  host.origin = `http://127.0.0.1:${server.address().port}`;
  host.close = () => { server.closeAllConnections(); server.close(); };
  const call = async (path, options) => {
    const response = await fetch(host.origin + '/api/discussions' + path, options);
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
  };
  host.get = (subject, id = project.id) => call('?' + new URLSearchParams(subject), { headers: { 'X-Compose-Workspace-Id': id } });
  host.post = (body, { id = project.id, token = TOKEN } = {}) => call('', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, ...(token && { 'x-compose-token': token }) }, body: JSON.stringify(body) });
  return host;
}
