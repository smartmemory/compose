/**
 * COMP-V2-ACCEPTANCE-FIXES-1 A05-N9, the other doors: an answer about a draft is true of the files. "Rejected" and "Approved"
 * for a draft that could not be taken away left it waiting, and the catalogue data sent beside a text was lost.
 */
import './helpers/git-env-scrub.js';
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import YAML from 'yaml';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';
import { specToModel } from '../src/lib/pipeline-model.js';

const SPEC = 'version: 1\nflows:\n  main:\n    steps:\n      - id: a\n        do: "x"\n';
let root, data, server, url, sent;
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const waiting = async () => (await (await fetch(`${url}/api/pipeline/draft`)).json()).draft;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'pipeline-draft-answers-'));
  const app = express();
  app.use(express.json());
  attachPipelineRoutes(app, { broadcastMessage: (m) => sent.push(m), scheduleBroadcast() {}, getDataDir: () => data, getPipelinesDir: () => join(root, 'pipelines'),
    stratumClient: { validate: async () => ({ valid: true }) } });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { data = mkdtempSync(join(root, 'data-')); mkdirSync(join(data, 'approved-specs')); sent = []; });
afterEach(() => chmodSync(data, 0o755));
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });

for (const [door, says] of [['reject', /not rejected/], ['approve', /Nothing was approved/]]) {
  test(`${door}: a draft that cannot be taken away is not answered as done`, { skip: process.getuid?.() === 0 && 'root writes everywhere' }, async () => {
    const { draftId } = (await post('/api/pipeline/draft', { spec: SPEC, metadata: { id: 'mine' } })).data;
    sent = [];
    chmodSync(data, 0o555);
    const answer = await post(`/api/pipeline/draft/${door}`, { draftId });
    assert.equal(answer.status, 500, JSON.stringify(answer.data));
    assert.match(answer.data.error, says);
    assert.match(answer.data.error, /folder writable, then try again/);
    assert.equal((await waiting()).draftId, draftId);
    assert.deepEqual(sent, [], 'nobody is told it is resolved');
    assert.deepEqual(readdirSync(join(data, 'approved-specs')), []);
    chmodSync(data, 0o755);
    assert.equal((await post(`/api/pipeline/draft/${door}`, { draftId })).status, 200);
    assert.equal(await waiting(), null);
  });
}

for (const [what, close] of [['has no folder for approved ones yet', () => { rmSync(join(data, 'approved-specs'), { recursive: true }); return data; }],
  ['may not write approved ones', () => join(data, 'approved-specs')]]) {
  test(`approve in a project that ${what}: a plain sentence, the draft stays`, { skip: process.getuid?.() === 0 && 'root writes everywhere' }, async () => {
    const { draftId } = (await post('/api/pipeline/draft', { spec: SPEC, metadata: { id: 'mine' } })).data;
    sent = [];
    const closed = close();
    chmodSync(closed, 0o555);
    const answer = await post('/api/pipeline/draft/approve', { draftId });
    chmodSync(closed, 0o755);
    assert.equal(answer.status, 500, JSON.stringify(answer.data));
    assert.match(answer.data.error, /^Nothing was approved\. .*still waiting.*folder is writable.*try again\.$/);
    assert.ok(!answer.data.error.includes(root), 'no path');
    assert.deepEqual(sent, []);
    assert.equal((await waiting()).draftId, draftId);
    assert.equal((await post('/api/pipeline/draft/approve', { draftId })).status, 200);
  });
}

test('a draft that cannot be written down: a plain sentence, no draft', { skip: process.getuid?.() === 0 && 'root writes everywhere' }, async () => {
  chmodSync(data, 0o555);
  const res = await fetch(`${url}/api/pipeline/draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spec: SPEC, metadata: { id: 'mine' } }) });
  const text = await res.text();
  assert.equal(res.status, 500);
  assert.ok(text.startsWith('{'), text.slice(0, 200));
  assert.ok(!JSON.parse(text).error.includes(root), text);
  assert.match(JSON.parse(text).error, /^No draft was made\. .*folder is writable.*try again\.$/);
  assert.equal(await waiting(), null);
  assert.deepEqual(sent, []);
});

for (const [route, starts, body] of [['save', /^Your edits are still here\./, { file: 'mine.stratum.yaml', flowName: 'main', force: true }],
  ['save-as-template', /^The template was not saved\./, { filename: 'new.stratum.yaml', metadata: { id: 'new' } }]]) {
  test(`${route} into a folder nobody may write to: a plain sentence, the raw reason beside it`, { skip: process.getuid?.() === 0 && 'root writes everywhere' }, async () => {
    const folder = join(root, 'pipelines'), file = join(folder, 'mine.stratum.yaml');
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, SPEC);
    chmodSync(file, 0o444);
    chmodSync(folder, 0o555);
    const model = specToModel(YAML.parse(SPEC.replace('"x"', '"y"')));
    const { status, data: answer } = await post(`/api/pipeline/${route}`, { ...body, model });
    chmodSync(folder, 0o755);
    chmodSync(file, 0o644);
    assert.equal(status, 500, JSON.stringify(answer));
    assert.match(answer.error, starts);
    assert.match(answer.error, /folder is writable.*try again\.$/);
    assert.ok(!answer.error.includes(root), 'no path');
    assert.ok(answer.detail.includes(root), 'the raw reason is for the console');
    assert.equal(readFileSync(file, 'utf8'), SPEC);
    rmSync(folder, { recursive: true });
  });
}

test('an approved draft keeps the catalogue data that was sent beside its text', async () => {
  const { draftId } = (await post('/api/pipeline/draft', { spec: SPEC, metadata: { id: 'mine', label: 'My flow' } })).data;
  const { status, data: answer } = await post('/api/pipeline/draft/approve', { draftId });
  assert.equal(status, 200, JSON.stringify(answer));
  const text = readFileSync(join(data, 'approved-specs', `${draftId}.yaml`), 'utf8');
  assert.match(text, /^# metadata:\n#   id: "mine"\n#   label: "My flow"\n/);
  assert.ok(text.endsWith(SPEC));
});
