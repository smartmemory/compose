// A disposable project with two features, an interview file, one commit and one version tag, and the real observation
// route over it. `workspace` can be exchanged by a test to play another open project.
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { isolatedGitEnv } from './git-sandbox.js';
import { attachProductObservation } from '../../server/product-observation.js';

export const TOKEN = 'test-token';
export const INTERVIEW = 'docs/interviews/rd-4.md';

export function observationProject(name = 'example', compose = {}) {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'test_observation_')));
  const root = join(parent, name);
  const put = (file, text) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), text); };
  put('.compose/compose.json', JSON.stringify({ workspaceId: name, ...compose }));
  for (const [code, title] of [['RD-4', 'Export the open rows'], ['RD-5', 'Print the open rows']])
    put(`docs/features/${code}/feature.json`, JSON.stringify({ code, title, description: title, status: 'PLANNED' }));
  put('ROADMAP.md', '# Roadmap\n\n| Feature | Title | Status |\n| --- | --- | --- |\n| RD-4 | Export the open rows | PLANNED |\n| RD-5 | Print the open rows | PLANNED |\n');
  put(INTERVIEW, '# Interview\nThe reader expected one row for each open order.\n');
  put('.env', 'EXAMPLE=1\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8', env: isolatedGitEnv() }).trim();
  git('init', '-q');
  git('add', 'ROADMAP.md', 'docs');
  git('commit', '-qm', 'Export');
  git('tag', 'v1.2.0');
  return { parent, root, id: name, put, git, commit: git('rev-parse', 'HEAD'), dataDir: join(root, '.compose/data'),
    remove: () => rmSync(parent, { recursive: true, force: true }) };
}

export async function serve(project) {
  const host = { workspace: { root: project.root, id: project.id } };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workspace = host.workspace; next(); });
  attachProductObservation(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  host.origin = `http://127.0.0.1:${server.address().port}`;
  host.close = () => { server.closeAllConnections(); server.close(); };
  host.get = async (path = '', id = project.id) => {
    const response = await fetch(host.origin + '/api/process/observations' + path, { headers: { 'X-Compose-Workspace-Id': id } });
    return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
  };
  host.post = async (body, { id = project.id, token = TOKEN } = {}) => {
    const response = await fetch(host.origin + '/api/process/observations', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': id, ...(token && { 'x-compose-token': token }) }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return host;
}

let n = 0;
export const mark = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
export const interview = (more = {}) => ({ action: 'add', mark: mark(), feature: 'RD-4', seenBy: 'Warehouse planner', seenOn: '2026-12-20',
  expected: 'One row for each open order', happened: 'The file had 240 rows and no heading', release: 'v1.2.0', source: INTERVIEW, ...more });
