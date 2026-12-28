import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import express from 'express';
import { FileWatcherServer } from '../server/file-watcher.js';
import { withProjectContext } from '../server/project-root.js';

test('tracker documents use the configured feature folder and recheck the selected version', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'test_compose_feature_files_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { paths: { docs: 'book/docs', features: 'book/docs/features' } };
  const dir = join(root, config.paths.features, 'TEST-1a');
  for (const folder of [dir, join(dir, 'checks'), dir + '0']) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'plan.md'), folder === dir ? 'first' : 'other');
  }
  const app = express(), server = createServer(app);
  app.use((req, res, next) => withProjectContext({ targetRoot: root, config }, next));
  const watcher = new FileWatcherServer({ projectRoot: root });
  watcher.attach(server, app, { watch: false });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { watcher.close(); server.close(); });
  async function get(endpoint, params, status = 200) {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/' + endpoint + '?' + new URLSearchParams(params);
    const r = await fetch(url);
    assert.equal(r.status, status);
    return r.json();
  }
  const scope = { feature: 'TEST-1a' };
  const all = await get('files', {});
  assert.equal(all.files.length, 3);
  const list = await get('files', scope);
  assert.equal(list.prefix, 'book/docs/features/TEST-1a/');
  assert.deepEqual(list.files.map((f) => f.path), [list.prefix + 'checks/plan.md', list.prefix + 'plan.md']);
  const { path, revision } = list.files[1];
  const choice = { ...scope, path, revision };
  assert.equal((await get('file', choice)).content, 'first');
  // A14-F1: both reads name the version, the SHA-256 of the text sent (document-read-contract.json).
  const ajv = new Ajv();
  const contract = JSON.parse(readFileSync(new URL('../docs/features/COMP-ROOM-LIBRARY/document-read-contract.json', import.meta.url), 'utf8'));
  ajv.addSchema(contract);
  const first = createHash('sha256').update('first').digest('hex');
  for (const [params, kind] of [[choice, 'featureDocument'], [{ path }, 'projectFile']]) {
    const answer = await get('file', params);
    assert.equal(answer.version, first);
    const check = ajv.getSchema(contract.$id + '#/definitions/' + kind);
    assert.ok(check(answer), JSON.stringify(check.errors));
  }
  writeFileSync(join(dir, 'plan.md'), 'later');
  await get('file', choice, 409);
  const fresh = (await get('files', scope)).files[1];
  assert.equal((await get('file', { ...scope, path, revision: fresh.revision })).content, 'later');
  renameSync(join(dir, 'plan.md'), join(dir, 'moved.md'));
  await get('file', choice, 404);
  await get('files', { feature: 'unused' }, 404);
  mkdirSync(join(root, config.paths.features, 'EMPTY-1'));
  assert.deepEqual((await get('files', { feature: 'EMPTY-1' })).files, []);
  config.paths.features = join(root, 'relocated');
  mkdirSync(config.paths.features);
  renameSync(dir, join(config.paths.features, 'TEST-1a'));
  const moved = await get('files', scope);
  assert.equal(moved.files.length, 2);
  assert.equal(moved.prefix, 'relocated/TEST-1a/');
  const outside = mkdtempSync(join(tmpdir(), 'test_compose_external_docs_'));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const external = join(outside, 'TEST-1a');
  mkdirSync(external);
  writeFileSync(join(external, 'report.md'), 'review');
  config.paths.features = outside;
  const listed = await get('files', scope);
  assert.equal(listed.external, true);
  assert.equal(listed.files[0].path, 'TEST-1a/report.md');
  assert.ok(!JSON.stringify(listed).includes(outside));
  const report = { ...scope, path: listed.files[0].path, revision: listed.files[0].revision };
  assert.equal((await get('file', report)).content, 'review');
  writeFileSync(join(external, 'report.md'), 'x'.repeat(1024 * 1024 + 1));
  report.revision = (await get('files', scope)).files[0].revision;
  await get('file', report, 413);
});
