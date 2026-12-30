/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C9-G12-9): a save of a workflow, a template, a draft or an approval that is killed leaves the
 * old file or the new one. A page that still holds the text can save it over a file that was emptied or damaged meanwhile.
 */
import './helpers/git-env-scrub.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';
import { specToModel } from '../src/lib/pipeline-model.js';
import { killedWrite } from './helpers/killed-write.js';

const FILE = 'demo.stratum.yaml';
const TEXT = `# metadata:
#   id: demo
#   label: A person's own
version: 1
contracts:
  Note: { text: string, ok: boolean }
flows:
  entry: main
  main:
    input: { topic: string }
    output: { from: "\${join.output}", contract: Note }
    steps:
      - id: collect
        do: "Collect \${input.topic}"
        out: Note
      - id: join
        after: [collect]
        do: "Join \${collect.output.text}"
        out: Note
  second:
    input: { topic: string }
    steps:
      - id: only
        do: "Tell \${input.topic}"
`;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** The routes in a process of their own, asked one question. */
const ASK = `const { attachPipelineRoutes } = await load('server/pipeline-routes.js');
const express = (await load('node_modules/express/index.js')).default;
const app = express(); app.use(express.json({ limit: '5mb' }));
attachPipelineRoutes(app, { broadcastMessage() {}, scheduleBroadcast() {}, getDataDir: () => args.data, getPipelinesDir: () => args.pipelines, stratumClient: null });
const server = app.listen(0, '127.0.0.1', async () => {
  const res = await fetch('http://127.0.0.1:' + server.address().port + args.path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args.body) });
  console.log(res.status, await res.text()); process.exit(res.status === 200 ? 0 : 1);
});`;

let root, pipelines, data, server, url;
const file = () => join(pipelines, FILE);
const read = () => readFileSync(file(), 'utf8');
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const killedAt = (at, path, body) => killedWrite(at, ASK, { args: { data, pipelines, path, body } });
/** What the page sends after an edit of the step "join". */
function edited(extra = {}) {
  const model = specToModel(YAML.parse(TEXT));
  model.flows[0].steps[1].intent = 'Mine: ${collect.output.text}';
  return { file: FILE, model, flowName: 'main', baseHash: sha256(TEXT), ...extra };
}
const intent = () => YAML.parse(read()).flows.main.steps[1].do;

before(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-pipeline-whole-')));
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  attachPipelineRoutes(app, { broadcastMessage() {}, scheduleBroadcast() {}, getDataDir: () => data, getPipelinesDir: () => pipelines, stratumClient: null });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  pipelines = mkdtempSync(join(root, 'pipelines-')); data = mkdtempSync(join(root, 'data-'));
  writeFileSync(file(), TEXT);
});

describe('overwriting a single flow', () => {
  test('preserves the other writer’s shared fields, contracts and output references through a later save', async () => {
    const other = TEXT.replace('ok: boolean }', 'ok: boolean, added: string }\n  Extra: { text: string } # their comment')
      .replace('contract: Note', 'contract: Extra');
    writeFileSync(file(), other);
    const body = edited({ force: true, baseText: TEXT, overwriteHash: sha256(other) });
    body.model.contracts.Note.local = 'number';
    const saved = await post('/api/pipeline/save', body);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const model = specToModel(YAML.parse(saved.data.text));
    model.flows[1].steps[0].intent = 'Second save';
    const next = await post('/api/pipeline/save', { file: FILE, wholeSpec: true, model, baseHash: saved.data.hash });
    assert.equal(next.status, 200, JSON.stringify(next.data));
    const current = YAML.parse(read());
    assert.deepEqual(current.contracts.Note, { text: 'string', ok: 'boolean', local: 'number', added: 'string' });
    assert.deepEqual(current.contracts.Extra, { text: 'string' });
    assert.match(read(), /their comment/);
    assert.equal(current.flows.main.output.contract, 'Extra');
    assert.match(intent(), /^Mine/);
    assert.equal(current.flows.second.steps[0].do, 'Second save');
  });

  test('keeps an intentional deletion from disk and refuses a collision on the same shared field', async () => {
    const other = TEXT.replace('text: string, ok: boolean', 'text: number');
    writeFileSync(file(), other);
    const body = edited({ force: true, baseText: TEXT, overwriteHash: sha256(other) });
    body.model.contracts.Note.text = 'boolean';
    const conflict = await post('/api/pipeline/save', body);
    assert.equal(conflict.status, 422);
    assert.match(conflict.data.error, /Note.*text/);
    assert.equal(read(), other);
    const save = await post('/api/pipeline/save', edited({ force: true, baseText: TEXT, overwriteHash: sha256(other) }));
    assert.equal(save.status, 200);
    assert.deepEqual(YAML.parse(read()).contracts.Note, { text: 'number' });
  });
});

describe('killed in the middle of', () => {
  test('an editor overwrite with recovery text must identify the version being replaced', async () => {
    const other = TEXT.replace('Collect', 'Someone else');
    writeFileSync(file(), other);
    const result = await post('/api/pipeline/save', edited({ force: true, baseText: TEXT, baseHash: sha256(TEXT) }));
    assert.equal(result.status, 409);
    assert.equal(result.data.currentHash, sha256(other));
    assert.equal(read(), other);
  });
  test('a save: the old workflow stands, its mode too, and the next save leaves nothing beside it', async () => {
    chmodSync(file(), 0o640);
    await killedAt(file(), '/api/pipeline/save', edited());
    assert.equal(read(), TEXT);
    assert.deepEqual((await (await fetch(`${url}/api/pipeline/specs`)).json()).specs.map((s) => s.file), [FILE]);
    assert.equal((await post('/api/pipeline/save', edited())).status, 200);
    assert.match(intent(), /^Mine/);
    assert.equal(statSync(file()).mode & 0o777, 0o640);
    assert.deepEqual(readdirSync(pipelines), [FILE]);
  });
  test('a save on a full disk: the page is told, the old workflow stands and nothing is left beside it', async () => {
    const run = await killedWrite(file(), ASK, { full: true, args: { data, pipelines, path: '/api/pipeline/save', body: edited() } });
    assert.match(run.stdout, /^500 .*ENOSPC/, run.stderr);
    assert.equal(read(), TEXT);
    assert.deepEqual(readdirSync(pipelines), [FILE]);
  });
  test('a new template: no file, and the same save works afterwards', async () => {
    const name = 'mine.stratum.yaml';
    const body = { filename: name, model: edited().model, metadata: { id: 'mine' } };
    await killedAt(join(pipelines, name), '/api/pipeline/save-as-template', body);
    assert.equal(existsSync(join(pipelines, name)), false);
    assert.equal((await post('/api/pipeline/save-as-template', body)).status, 200);
    assert.deepEqual(readdirSync(pipelines).sort(), [FILE, name]);
    assert.equal((await post('/api/pipeline/save-as-template', { ...body, metadata: { id: 'other' } })).status, 400);
  });
  test('a draft: no draft, and an approval: the draft still waits and can be approved', async () => {
    const draftFile = join(data, 'pipeline-draft.json');
    await killedAt(draftFile, '/api/pipeline/draft', { templateId: 'demo' });
    assert.equal(existsSync(draftFile), false);
    const { draftId } = (await post('/api/pipeline/draft', { templateId: 'demo' })).data;
    const approved = join(data, 'approved-specs', `${draftId}.yaml`);
    mkdirSync(join(data, 'approved-specs'));
    await killedAt(approved, '/api/pipeline/draft/approve', { draftId });
    assert.equal(existsSync(approved), false);
    assert.equal((await post('/api/pipeline/draft/approve', { draftId })).status, 200);
    assert.deepEqual(readdirSync(join(data, 'approved-specs')), [`${draftId}.yaml`]);
  });
});

describe('a page that still holds the workflow', () => {
  test('recovery keeps the catalog and comments throughout the workflow, including a second recovery', async () => {
    const original = TEXT.replace('  main:', '  # Rationale for collecting first\n  main:')
      .replace('  second:', '  second: # Keep this independent')
      .replace('do: "Join ${collect.output.text}"', 'do: "Join ${collect.output.text}" # Joining note');
    for (const wholeSpec of [false, true]) {
      let baseText = original;
      for (const damaged of ['', 'version: [']) {
        writeFileSync(file(), damaged);
        const body = edited({ baseText, baseHash: sha256(baseText), force: true, overwriteHash: sha256(damaged),
          ...(wholeSpec && { wholeSpec, flowName: undefined }) });
        const saved = await post('/api/pipeline/save', body);
        assert.equal(saved.status, 200, JSON.stringify(saved.data));
        assert.match(read(), /^# metadata:\n# {3}id: demo/);
        assert.match(read(), /# Rationale for collecting first/);
        assert.match(read(), /# Keep this independent/);
        assert.match(read(), /# Joining note/);
        assert.match(intent(), /^Mine/);
        assert.equal(saved.data.text, read());
        assert.equal(saved.data.hash, sha256(read()));
        baseText = saved.data.text;
      }
    }
  });
  test('overwrite applies only to the version in the question, and rejects a mismatched recovery copy', async () => {
    const body = edited({ force: true, baseText: TEXT, overwriteHash: sha256('') });
    const newer = '# New notes\n' + TEXT;
    writeFileSync(file(), newer);
    const stale = await post('/api/pipeline/save', body);
    assert.equal(stale.status, 409);
    assert.equal(stale.data.currentHash, sha256(newer));
    assert.equal(read(), newer);
    writeFileSync(file(), '');
    for (const [baseText, baseHash] of [[newer, sha256(TEXT)], ['broken: [', sha256('broken: [')], ['', sha256('')]]) {
      const bad = await post('/api/pipeline/save', { ...body, baseText, baseHash });
      assert.equal(bad.status, 400);
      assert.equal(read(), '');
    }
  });
  for (const [what, onDisk] of [['empty', ''], ['cut short', TEXT.slice(0, TEXT.indexOf('collect') + 4) + '\n  - {'], ['without flows', 'version: 1\n']]) {
    test(`saves it over a file that is ${what}, after the question`, async () => {
      for (const body of [edited(), edited({ flowName: undefined, wholeSpec: true })]) {
        writeFileSync(file(), onDisk);
        const asked = await post('/api/pipeline/save', body);
        assert.equal(asked.status, 409);
        assert.equal(asked.data.conflict, true);
        assert.equal(read(), onDisk);
        const saved = await post('/api/pipeline/save', { ...body, force: true });
        assert.equal(saved.status, 200, JSON.stringify(saved.data));
        assert.match(saved.data.notice, /empty or damaged/);
        assert.equal(saved.data.hash, sha256(read()));
        assert.match(intent(), /^Mine/);
        assert.deepEqual(Object.keys(YAML.parse(read()).flows), ['entry', 'main', 'second']);
        if (what === 'cut short') assert.match(read(), /^# metadata:\n# {3}id: demo/);
      }
    });
  }
  test('but part of a workflow never replaces a damaged file', async () => {
    writeFileSync(file(), '');
    const { model } = edited();
    delete model._doc;
    assert.equal((await post('/api/pipeline/save', edited({ model, force: true }))).status, 400);
    assert.equal(read(), '');
  });
});
