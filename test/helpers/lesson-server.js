import express from 'express';
import { once } from 'node:events';
import { attachLessonEvidence } from '../../server/lesson-evidence.js';

/** The real route over `root`, as the desktop's token calls it. */
export async function serve(t, root, env = {}) {
  const before = { ...process.env };
  Object.assign(process.env, { COMPOSE_API_TOKEN: 'test-token', ...env });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workspace = { id: 'test-history', root }; next(); });
  attachLessonEvidence(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections(); server.close();
    for (const key of ['COMPOSE_API_TOKEN', ...Object.keys(env)]) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  });
  const url = `http://127.0.0.1:${server.address().port}/api/process/lessons`;
  const post = async (body, headers = {}) => {
    const response = await fetch(url, { method: 'POST', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': 'test-history', 'x-compose-token': 'test-token', ...headers } });
    return { status: response.status, body: await response.json() };
  };
  const read = async () => (await fetch(url, { headers: { 'X-Compose-Workspace-Id': 'test-history' } })).json();
  return { post, read, url };
}
