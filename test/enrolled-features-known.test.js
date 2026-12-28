/**
 * Validate and QA scope know a feature of an enrolled roadmap (COMP-ROOM-ACCEPTANCE A10 F3). Its record is not in the
 * feature folder, so both said that it does not exist, word for word as for an invented code.
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import express from 'express';
import { attachValidateRoutes } from '../server/validate-routes.js';
import { attachQaScopeRoutes } from '../server/qa-scope-routes.js';
import { noFeatureFolder } from '../lib/roadmap-reader/enrolled-feature.js';

const SHA = 'a'.repeat(64);
const RECORDS = '.compose/roadmaps/cut/records';
let root, server;
const write = (path, value) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
};
const manifest = () => write('.compose/roadmap-portfolio.json', {
  version: 1,
  enrollment: { workspace: 'desk', project: 'app', digest: SHA, revision: SHA, catalog: SHA, evidence: SHA },
  products: [{ id: 'app', root: '.', projects: [{ id: 'app', records: RECORDS, resources: [{ kind: 'folder', path: '.' }] }] }],
});
const record = (code, extra = {}) => write(`${RECORDS}/${code}/feature.json`, { code, description: 'Work ' + code, status: 'PLANNED', level: 'feature', links: [], ...extra });
const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: { Connection: 'close' } })).json();
const validate = (code) => get('/api/validate?scope=feature&featureCode=' + code);
const scope = (code) => get('/api/qa-scope?featureCode=' + code);

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'test_enrolled_known_')));
  write('.compose/compose.json', { workspaceId: 'desk' });
  manifest();
  record('RD-4', { filesChanged: ['pages/users/index.tsx', 'lib/util.ts'] });
  record('RD-5', { aliases: ['OLD-5'] });
  record('RD-6', { status: 'IN_PROGRESS' });
  write('docs/features/RD-6/notes.md', 'notes');
  write('docs/features/RD-6/feature.json', { code: 'RD-6', description: 'Earlier copy', status: 'COMPLETE' });
  const app = express();
  app.use((req, _res, next) => { req.workspace = { id: 'desk', root }; next(); });
  attachValidateRoutes(app);
  attachQaScopeRoutes(app);
  server = await new Promise((done) => { const s = createServer(app).listen(0, '127.0.0.1', () => done(s)); });
});
after(() => { server?.close(); rmSync(root, { recursive: true, force: true }); });

test('A10-Na: a damaged record is not the same as no such feature', async () => {
  write('docs/features/QX-1/feature.json', '{"code": "QX-1", "sta');
  const answer = await scope('QX-1');
  assert.deepEqual([answer.found, answer.unavailable], [true, true]);
  assert.match(answer.error, /^The record of this feature could not be read\./);
  assert.equal((await scope('QX-2')).found, false);
});

test('Validate knows an enrolled feature and says what it did not check', async () => {
  for (const code of ['RD-5', 'OLD-5']) {
    const { findings } = await validate(code);
    assert.ok(!findings.some((f) => f.kind === 'FEATURE_NOT_FOUND'), code);
    assert.match(findings.find((f) => f.kind === 'ENROLLED_RECORD').detail, /in the enrolled roadmap.*not checked/);
  }
});

test('Validate still names an invented code', async () => {
  assert.deepEqual((await validate('NOPE-1')).findings.map((f) => f.kind), ['FEATURE_NOT_FOUND']);
});

test('Validate: a folder of an enrolled feature is not called unknown to the roadmap, and the roadmap status decides', async () => {
  const { findings } = await validate('RD-6');
  assert.ok(!findings.some((f) => f.kind === 'FOLDER_WITHOUT_ROADMAP_ROW'));
  assert.match(findings.find((f) => f.kind === 'MISSING_DESIGN_ARTIFACT').detail, /IN_PROGRESS/);
  const project = await get('/api/validate?scope=project');
  assert.ok(!project.findings.some((f) => f.kind === 'ORPHAN_FOLDER' && f.feature_code === 'RD-6'));
});

test('QA scope reads the changed files of an enrolled record', async () => {
  const body = await scope('RD-4');
  assert.equal(body.found, true);
  assert.deepEqual(body.filesChanged, ['pages/users/index.tsx', 'lib/util.ts']);
});

test('QA scope: an enrolled feature without recorded files is unavailable, an invented one is not found', async () => {
  const known = await scope('RD-5');
  assert.equal(known.unavailable, true);
  assert.equal(known.found, true);
  assert.match(known.error, /knows this feature/);
  assert.deepEqual(await scope('NOPE-1'), { found: false, featureCode: 'NOPE-1' });
});

test('an enrolled roadmap that cannot be read is unavailable, not "no such feature"', async () => {
  write('.compose/roadmap-portfolio.json', '{ broken');
  try {
    const checked = await validate('RD-5');
    assert.equal(checked.unavailable, true);
    assert.match(checked.error, /cannot be read/);
    const project = await get('/api/validate?scope=project');
    assert.ok(project.findings.some((f) => f.kind === 'ENROLLED_ROADMAP_UNREADABLE'));
    const files = await scope('RD-5');
    assert.equal(files.unavailable, true);
    assert.ok(!JSON.stringify([checked, files]).includes(root), 'no path on screen');
  } finally { manifest(); }
});

// COMP-V2-ACCEPTANCE-FIXES-1 C8. Two projects of one roadmap may use one short name. Nobody may pick one of the two unasked.
const twoProjects = () => {
  write('.compose/roadmap-portfolio.json', { version: 1, products: [{ id: 'app', root: 'app', projects: [
    { id: 'api', resources: [{ kind: 'folder', path: 'api' }] }, { id: 'engine', resources: [{ kind: 'folder', path: 'engine' }] }] }] });
  const put = (project, code, extra) => write(`app/docs/features/${project}/${code}/feature.json`,
    { code, description: project + ' ' + code, status: 'PLANNED', level: 'feature', links: [], ...extra });
  for (const project of ['api', 'engine']) write(`app/${project}/code.js`, '');
  put('api', 'BASE-1', { status: 'COMPLETE', filesChanged: ['pages/api/index.tsx'] });
  put('engine', 'BASE-1', { status: 'IN_PROGRESS', filesChanged: ['pages/engine/index.tsx'] });
  put('engine', 'ONLY-1', { filesChanged: ['pages/only/index.tsx'] });
};

test('a short name in two projects is refused with both names, the full name is answered', async () => {
  twoProjects();
  write('docs/features/BASE-1/notes.md', 'notes');
  try {
    const both = await scope('BASE-1');
    assert.deepEqual([both.found, both.unavailable, both.filesChanged], [true, true, undefined]);
    assert.match(both.error, /more than one project: api, engine/);
    assert.deepEqual((await scope('api:BASE-1')).filesChanged, ['pages/api/index.tsx']);
    assert.deepEqual((await scope('engine:BASE-1')).filesChanged, ['pages/engine/index.tsx']);
    assert.deepEqual((await scope('ONLY-1')).filesChanged, ['pages/only/index.tsx']);
    const { findings } = await validate('BASE-1');
    assert.match(findings.find((f) => f.kind === 'SHARED_FEATURE_NAME')?.detail ?? '', /api, engine/);
    assert.ok(!findings.some((f) => ['FEATURE_NOT_FOUND', 'FOLDER_WITHOUT_ROADMAP_ROW'].includes(f.kind)));
    assert.ok(!findings.some((f) => /IN_PROGRESS|COMPLETE/.test(f.detail)), 'no status of one of the two');
    const project = await get('/api/validate?scope=project');
    assert.ok(!project.findings.some((f) => f.kind === 'ORPHAN_FOLDER' && f.feature_code === 'BASE-1'));
    assert.match(noFeatureFolder(root, 'BASE-1'), /more than one project: api, engine/);
  } finally { manifest(); rmSync(join(root, 'docs/features/BASE-1'), { recursive: true }); }
});
