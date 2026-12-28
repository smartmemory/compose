// Creating a feature says what is true (COMP-V2-ACCEPTANCE-FIXES-1: A01-F2, A01-F3, A01-N6, A01-N8).
process.env.TZ = 'Pacific/Kiritimati'; // UTC+14: from 10:00 UTC on, the day here is the next one
process.env.COMPOSE_API_TOKEN = 'test-only';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { default: express } = await import('express');
const { attachFeatureScaffoldRoutes } = await import('../server/feature-scaffold-routes.js');
const { attachIdeaboxRoutes } = await import('../server/ideabox-routes.js');

const RAW = /feature-writer|_[A-Z]+_|EACCES|EPERM|ENOENT/;
const BODY = { code: 'A01-ONE', description: 'Show a greeting', phase: 'Backlog' };

async function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'compose-create-'));
  const roadmap = join(root, 'ROADMAP.md');
  mkdirSync(join(root, '.compose'));
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{"version":2}');
  writeFileSync(roadmap, '# Demo Roadmap\n');
  const app = express();
  app.use(express.json());
  attachFeatureScaffoldRoutes(app, { getProjectRoot: () => root });
  attachIdeaboxRoutes(app, { getProjectRoot: () => root, broadcastMessage: () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => { server.close(); if (existsSync(roadmap)) chmodSync(roadmap, 0o644); rmSync(root, { recursive: true, force: true }); });
  const post = async (path, body) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-compose-token': 'test-only' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const rows = (code) => readFileSync(roadmap, 'utf8').split('\n').filter((line) => line.startsWith('|') && line.includes(code)).length;
  return { root, roadmap, post, rows };
}

/** A folder in the place of the file: no process can write it, whoever runs the test. */
function block(file) {
  const text = existsSync(file) ? readFileSync(file) : null;
  rmSync(file, { force: true });
  mkdirSync(join(file, 'x'), { recursive: true });
  return () => { rmSync(file, { recursive: true }); if (text) writeFileSync(file, text); };
}

test('A01-F2: a code that is taken is refused in plain words', async (t) => {
  const { post } = await project(t);
  assert.equal((await post('/api/features/scaffold', BODY)).status, 200);
  const again = await post('/api/features/scaffold', { ...BODY, description: 'Something else' });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'This code is already used in this project. Choose another code, or open the feature that has it.');
  assert.match(again.body.detail, /A01-ONE/);
  assert.equal((await post('/api/features/scaffold', BODY)).status, 409, 'a finished feature is not created twice');
});

test('A01-F3: the recorded day is the day of the person', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-04T12:00:00Z') });
  const { root, post } = await project(t);
  assert.equal((await post('/api/features/scaffold', BODY)).status, 200);
  const folder = join(root, 'docs/features/A01-ONE');
  const { created, updated } = JSON.parse(readFileSync(join(folder, 'feature.json'), 'utf8'));
  assert.deepEqual([created, updated], ['2026-03-05', '2026-03-05']);
  assert.match(readFileSync(join(folder, 'design.md'), 'utf8'), /\*\*Created:\*\* 2026-03-05/);
});

test('A01-N6: a create that could not write ROADMAP.md is finished by the same request', async (t) => {
  const { roadmap, post, rows } = await project(t);
  chmodSync(roadmap, 0o444);
  const first = await post('/api/features/scaffold', BODY);
  if (first.status === 200) return t.skip('this account can write read-only files');
  assert.match(first.body.error, /^The feature is saved, but ROADMAP\.md could not be updated\./);
  assert.doesNotMatch(first.body.error, RAW);
  chmodSync(roadmap, 0o644);
  const again = await post('/api/features/scaffold', BODY);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(rows('A01-ONE'), 1);
});

test('A01-N6: a design document that could not be written is named, and the feature stands', async (t) => {
  const { root, post, rows } = await project(t);
  // The features folder holds the record; only the document has no place.
  const { addRoadmapEntry } = await import('../lib/feature-writer.js');
  const app = express();
  app.use(express.json());
  attachFeatureScaffoldRoutes(app, { getProjectRoot: () => root, addRoadmapEntry: async (...args) => {
    const made = await addRoadmapEntry(...args);
    chmodSync(join(root, 'docs/features/A01-ONE'), 0o555);
    return made;
  } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/features/scaffold', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-compose-token': 'test-only' }, body: JSON.stringify(BODY) });
  chmodSync(join(root, 'docs/features/A01-ONE'), 0o755);
  if (existsSync(join(root, 'docs/features/A01-ONE/design.md'))) return t.skip('this account can write read-only folders');
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(body.warning, /^The first design document could not be written\./);
  assert.doesNotMatch(body.warning, RAW);
  assert.equal(rows('A01-ONE'), 1);
});

test('A01-N8: a promoted idea has its roadmap row at once', async (t) => {
  const { post, rows } = await project(t);
  assert.equal((await post('/api/ideabox/ideas', { title: 'Say hello' })).status, 201);
  const made = await post('/api/ideabox/ideas/IDEA-1/promote', { featureCode: 'A01-TWO' });
  assert.equal(made.status, 200);
  assert.equal(made.body.warning, undefined);
  assert.equal(rows('A01-TWO'), 1);
});

test('A01-N8: the promotion stands and says so when the row could not be written', async (t) => {
  const { roadmap, post, rows } = await project(t);
  await post('/api/ideabox/ideas', { title: 'Say hello' });
  const repair = block(roadmap);
  const made = await post('/api/ideabox/ideas/IDEA-1/promote', { featureCode: 'A01-TWO' });
  assert.equal(made.status, 200);
  assert.match(made.body.warning, /^The item is saved, but it is not in ROADMAP\.md yet\./);
  assert.doesNotMatch(made.body.warning, RAW);
  repair();
  assert.equal((await post('/api/features/scaffold', BODY)).status, 200);
  assert.equal(rows('A01-TWO'), 1, 'the next new feature brings the item with it');
});
