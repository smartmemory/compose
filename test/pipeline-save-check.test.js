// tree-wide: reads every pipeline under pipelines and presets
/**
 * COMP-V2-ACCEPTANCE-FIXES-1 N5: a save or an approval the engine would refuse is refused with the place, and the file stays as it
 * was. The judge is the installed engine's own validateSpec. A check that could not happen is said, never passed off as done.
 */
import './helpers/git-env-scrub.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';
import { resolveStratumEngineDist } from '../server/stratum-spec-routes.js';
import { specToModel } from '../src/lib/pipeline-model.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = 'demo.stratum.yaml';
const TEXT = `# a person's own comment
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
        agent: claude
        do: "Join \${collect.output.text}"
        out: Note
`;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// COMPOSE_TEST_STRATUM_DIST names another built engine (its dist folder) to run this file against.
const engineDist = process.env.COMPOSE_TEST_STRATUM_DIST || resolveStratumEngineDist();
const validateSpec = engineDist && (await import(pathToFileURL(join(engineDist, 'ir', 'validate.js')).href)).validateSpec;
// pipeline-check.js is part of the fix: without it the plain engine answer stands in, so this file also runs on the base.
const { createEngineCheck } = await import('../server/pipeline-check.js').catch(() => ({}));
const engine = createEngineCheck ? createEngineCheck({ engineDist }) : { validate: async (text) => {
  const verdict = validateSpec(YAML.parse(text));
  return { valid: verdict.ok, errors: verdict.errors };
} };

let root, pipelines, data, server, url, stratumClient;
const file = () => join(pipelines, FILE);
const read = () => readFileSync(file(), 'utf8');
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
/** Save the file as the editor does, after `change` edited the step "join". */
function save(change, extra = {}, text = TEXT) {
  const model = specToModel(YAML.parse(text));
  change(model.flows[0].steps.find((s) => s.id === 'join') ?? model.flows[0].steps[0], model);
  return post('/api/pipeline/save', { file: FILE, model, flowName: 'main', baseHash: sha256(text), ...extra });
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'pipeline-save-check-'));
  pipelines = join(root, 'pipelines');
  data = join(root, 'data');
  mkdirSync(pipelines); mkdirSync(data);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  const client = { validate: (text) => stratumClient.validate(text) };
  const deps = { broadcastMessage() {}, scheduleBroadcast() {}, getDataDir: () => data, getPipelinesDir: () => pipelines };
  attachPipelineRoutes(app, { ...deps, stratumClient: client });
  const bare = express.Router();
  attachPipelineRoutes(bare, { ...deps, stratumClient: null });
  app.use('/bare', bare);
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { stratumClient = engine; writeFileSync(file(), TEXT); rmSync(join(data, 'pipeline-draft.json'), { force: true }); });

function refused(answer, ...words) {
  assert.equal(answer.status, 422, JSON.stringify(answer.data));
  for (const word of words) assert.ok(answer.data.error.includes(word), `"${word}" in: ${answer.data.error}`);
  assert.doesNotMatch(answer.data.error, /flows\.main|steps\[|[A-Z]+_[A-Z]+/, 'plain words, no path and no code');
  assert.equal(read(), TEXT, 'the file stays');
}

describe('saving a workflow the engine refuses', { skip: !engineDist && 'no built Stratum engine' }, () => {
  test('a good edit is saved, checked, comment kept', async () => {
    const answer = await save((s) => { s.intent = 'Join it: \${collect.output.text}'; });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.equal(answer.data.checked, true);
    assert.equal(answer.data.notice, undefined);
    assert.match(read(), /^# a person's own comment/);
    assert.match(read(), /Join it/);
  });
  test('an agent that was cleared is gone from the file', async () => {
    const answer = await save((s) => { s.agent = undefined; });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.doesNotMatch(read(), /agent:/);
  });
  test('an unknown dependency', async () => refused(await save((s) => { s.depends_on = ['collect', 'colect']; }), 'step "join"', 'depends on 2', 'colect'));
  test('an unknown reference', async () => refused(await save((s) => { s.intent = 'Join ${colect.output.text}'; }), 'step "join"', 'instruction', 'colect'));
  test('a circle', async () => refused(await save((_s, m) => { m.flows[0].steps[0].depends_on = ['join']; }), 'circle'));
  test('Overwrite does not get past the check either', async () => refused(await save((s) => { s.depends_on = ['colect']; }, { force: true }), 'step "join"'));

  const misspelt = (s) => { s.ensure = [{ expr: 'reslt.ok == true' }]; };
  const older = !!engineDist && validateSpec((() => {
    const spec = YAML.parse(TEXT); misspelt(spec.flows.main.steps[1]); return spec;
  })()).ok;
  test('an unknown name in a check', { skip: older && 'this Stratum does not look at names in plain expressions' }, async () => {
    refused(await save(misspelt), 'step "join"', 'check 1', 'reslt');
  });

  test('approving a refused draft: said with the place, the draft stays', async () => {
    const spec = TEXT.replace('after: [collect]', 'after: [colect]');
    const draft = (await post('/api/pipeline/draft', { spec, metadata: { id: 'x' } })).data;
    const answer = await post('/api/pipeline/draft/approve', { draftId: draft.draftId });
    assert.equal(answer.status, 422);
    assert.match(answer.data.error, /step "join", depends on 1: .*colect/);
    assert.ok(existsSync(join(data, 'pipeline-draft.json')));
    assert.ok(!existsSync(join(data, 'approved-specs')));
  });

  test('every shipped workflow passes the check, or is said to be in the older format', async () => {
    const { checkWorkflow } = await import('../server/pipeline-check.js');
    let checked = 0;
    for (const dir of ['pipelines', 'presets']) {
      for (const name of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.stratum.yaml'))) {
        const answer = await checkWorkflow(readFileSync(join(ROOT, dir, name), 'utf8'), engine);
        assert.equal(answer.ok, true, `${dir}/${name}: ${answer.error}`);
        if (answer.checked) checked += 1;
      }
    }
    assert.ok(checked >= 5, `${checked} checked`);
  });
});

describe('a check that did not happen is said', () => {
  const edit = (s) => { s.intent = 'Join them'; };
  test('no engine', async () => {
    const model = specToModel(YAML.parse(TEXT)); edit(model.flows[0].steps[1]);
    const answer = await post('/bare/api/pipeline/save', { file: FILE, model, flowName: 'main', baseHash: sha256(TEXT) });
    assert.equal(answer.status, 200);
    assert.equal(answer.data.checked, false);
    assert.match(answer.data.notice, /^Saved, but not checked: /);
    assert.match(read(), /Join them/);
  });
  test('an engine that throws', async () => {
    stratumClient = { validate: async () => { throw new Error('gone'); } };
    const answer = await save(edit);
    assert.equal(answer.status, 200);
    assert.match(answer.data.notice, /^Saved, but not checked: the workflow check could not be reached\.$/);
  });
  test('a file in the older format', async () => {
    const old = 'version: "0.3"\nflows:\n  main:\n    steps:\n      - {id: a, agent: claude, intent: One}\n';
    writeFileSync(file(), old);
    const answer = await save((s) => { s.intent = 'Two'; }, {}, old);
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.match(answer.data.notice, /older format/);
    assert.match(read(), /Two/);
  });
  test('the file changed while the check ran: nothing is written over it, not even by Overwrite', async () => {
    for (const force of [false, true]) {
      writeFileSync(file(), TEXT);
      const other = TEXT.replace('own comment', 'other save');
      stratumClient = { validate: async () => { writeFileSync(file(), other); return { valid: true }; } };
      const answer = await save(edit, { force });
      assert.equal(answer.status, 409, JSON.stringify(answer.data));
      assert.equal(answer.data.currentHash, sha256(other));
      assert.equal(read(), other);
    }
  });
});
