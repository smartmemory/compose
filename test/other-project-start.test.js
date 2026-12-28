/**
 * other-project-start.test.js: a piece that waits for one of another project, asked through the routers the server really
 * uses (WorkspaceRuntime), not through a bare app (C9-G04-2). What the other project says of its own piece counts, once it is
 * open here. The state of the copy never does.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { FileWatcherServer } from '../server/file-watcher.js';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { attachLocalReader } from '../server/roadmap-reader.js';
import { getTargetRoot, switchProject } from '../server/project-root.js';

const write = (path, text) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text)); };
const record = (root, code, status, more = {}) => write(join(root, 'docs/features', code, 'feature.json'), { code, title: `Title of ${code}`, description: `About ${code}`, status, ...more });
const roadmap = (rows) => `# Roadmap\n\n## Phase 1: One\n\n| ID | Item | Status |\n|---|---|---|\n${rows.map(([code, status]) => `| ${code} | About ${code} | ${status} |`).join('\n')}\n`;

function project(root, id, rows, more = {}) {
  write(join(root, '.compose/compose.json'), { workspaceId: id, capabilities: { stratum: false }, paths: { roadmap: 'ROADMAP.md' }, roadmap: { narrative: true } });
  write(join(root, 'ROADMAP.md'), roadmap(rows));
  for (const [code, status] of rows) record(root, code, status, more[code]);
}

for (const remote of [false, true]) {
  test(`the word of the other open project counts at every check of a start${remote ? ', on a remote server too' : ''}`, async (t) => {
    t.mock.method(FileWatcherServer.prototype, 'startWatching', () => {});
    const before = getTargetRoot(), saved = process.env.COMPOSE_API_TOKEN;
    process.env.COMPOSE_API_TOKEN = 'other-project';
    const base = mkdtempSync(join(tmpdir(), 'other-project-')), main = join(base, 'main'), desk = join(base, 'desk');
    project(main, 'main', [['PL-0', 'COMPLETE'], ['MU-4', 'PLANNED']], { 'MU-4': { depends_on: ['PL-0'] } });
    write(join(main, '.compose/roadmap.json'), { workspaces: [{ id: 'desk', links: ['PL-0'] }] });
    project(desk, 'desk', [['PL-0', 'PLANNED']]);

    const app = express();
    app.use(express.json());
    const runtime = new WorkspaceRuntime(null);
    runtime.switch(main);
    app.use((req, res, next) => runtime.handle(req, res, next));
    if (!remote) attachLocalReader(app, runtime, {});
    const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
    t.after(() => {
      server.close(); runtime.close(); switchProject(before);
      if (saved === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = saved;
      rmSync(base, { recursive: true, force: true });
    });
    const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).json();
    const check = () => get('/api/build/feature-check?featureCode=MU-4');
    const all = async () => { const { order, leftOut } = await get('/api/build/all-check'); return { order: order.map((r) => r.code), left: leftOut.map((r) => `${r.code} ${r.why}`).join('; ') }; };

    // Not open yet: the copy says COMPLETE and nobody confirms it (A04-N3).
    assert.match((await check()).why, /PL-0 \(not confirmed by its own project desk: open that project once/);

    // The advice is followed. The project itself says it is not done: the copy still does not count.
    runtime.switch(desk);
    runtime.switch(main);
    assert.match((await check()).why, /PL-0 \(not done yet in its own project desk\)/);
    assert.match((await all()).left, /MU-4 waits for PL-0 \(not done yet in its own project desk\)/);

    // Finished there: it can be started here, by itself and in Build all.
    project(desk, 'desk', [['PL-0', 'COMPLETE']]);
    assert.equal((await check()).state, 'ready');
    assert.ok((await all()).order.includes('MU-4'), JSON.stringify(await all()));
    const id = runtime.active.store.createItem({ type: 'feature', title: 'Title of MU-4' }).id;
    const started = await fetch(`http://127.0.0.1:${server.address().port}/api/vision/items/${id}/lifecycle/start`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-compose-token': 'other-project' }, body: JSON.stringify({ featureCode: 'MU-4' }) });
    const said = await started.json();
    assert.doesNotMatch(said.error ?? '', /not confirmed|waits for/);
  });
}
