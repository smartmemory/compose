/**
 * COMP-V2-ACCEPTANCE-FIXES-1 N6: a workflow saved as a template is one the engine accepts and that can start. Templates saved in the
 * old form (a real `metadata` key) stay listed and can start too, and nobody rewrites the person's file.
 */
import './helpers/git-env-scrub.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';
import { resolveStratumEngineDist } from '../server/stratum-spec-routes.js';
import { resolvePlanSpecValues } from '../lib/stratum-mcp-client.js';
import { specToModel } from '../src/lib/pipeline-model.js';

const SPEC = `version: 1
contracts:
  Note: { text: string }
flows:
  entry: main
  main:
    input: { topic: string }
    output: { from: "\${collect.output}", contract: Note }
    steps:
      # what this step is for
      - { id: collect, do: "Collect \${input.topic}", out: Note }
`;
const OLD = `# written by hand
metadata:
  id: old-one
  label: "Old: one"
  estimated_minutes: 5
${SPEC}`;

// COMPOSE_TEST_STRATUM_DIST names another built engine (its dist folder) to run this file against.
const engineDist = process.env.COMPOSE_TEST_STRATUM_DIST || resolveStratumEngineDist();
const validateSpec = engineDist && (await import(pathToFileURL(join(engineDist, 'ir', 'validate.js')).href)).validateSpec;
const { createEngineCheck } = await import('../server/pipeline-check.js').catch(() => ({}));
/** What the engine says to the workflow as a start sends it (StratumMcpClient.plan). */
const startAnswer = (text) => { const v = validateSpec(resolvePlanSpecValues(YAML.parse(text), { topic: 'tea' })); return v.ok ? 'accepted' : JSON.stringify(v.errors); };

let root, pipelines, data, server, url, stratumClient;
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const templates = async () => (await (await fetch(url + '/api/pipeline/templates')).json()).templates;
const saveAs = (metadata, change = () => {}, filename = 'mine.stratum.yaml') => {
  const model = specToModel(YAML.parse(SPEC)); change(model.flows[0].steps[0]);
  return post('/api/pipeline/save-as-template', { filename, model, metadata });
};

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'pipeline-template-format-'));
  pipelines = join(root, 'pipelines'); data = join(root, 'data');
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  attachPipelineRoutes(app, {
    broadcastMessage() {}, scheduleBroadcast() {}, getDataDir: () => data, getPipelinesDir: () => pipelines,
    stratumClient: { validate: (text) => stratumClient.validate(text) },
  });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  stratumClient = createEngineCheck?.({ engineDist }) ?? { validate: async () => ({ valid: true }) };
  for (const dir of [pipelines, data]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); }
});

describe('a workflow saved as a template', { skip: !engineDist && 'no built Stratum engine' }, () => {
  test('is listed with everything typed in, and the engine accepts the file as it is', async () => {
    const metadata = { id: 'mine', label: 'It\'s "mine": # 1\nsecond line', description: 'über – ok', category: 'custom', estimated_minutes: 20 };
    const answer = await saveAs(metadata);
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.equal(answer.data.checked, true);
    const text = readFileSync(join(pipelines, 'mine.stratum.yaml'), 'utf8');
    const verdict = validateSpec(YAML.parse(text));
    assert.ok(verdict.ok, JSON.stringify(verdict.errors));
    assert.equal(startAnswer(text), 'accepted');
    const [row] = await templates();
    for (const [key, value] of Object.entries(metadata)) assert.equal(row[key], value, key);
    assert.equal(row.tsCompatible, true);
  });
  test('one the engine refuses is refused with the place, and no file appears', async () => {
    const answer = await saveAs({ id: 'mine' }, (s) => { s.depends_on = ['gone']; });
    assert.equal(answer.status, 422, JSON.stringify(answer.data));
    assert.match(answer.data.error, /step "collect", depends on 1/);
    assert.equal(existsSync(join(pipelines, 'mine.stratum.yaml')), false);
  });
  test('a file or an id that appears while the check runs is not written over', async () => {
    stratumClient = { validate: async () => { writeFileSync(join(pipelines, 'mine.stratum.yaml'), 'theirs'); return { valid: true }; } };
    assert.equal((await saveAs({ id: 'mine' })).status, 400);
    assert.equal(readFileSync(join(pipelines, 'mine.stratum.yaml'), 'utf8'), 'theirs');
    stratumClient = { validate: async () => { writeFileSync(join(pipelines, 'other.stratum.yaml'), OLD); return { valid: true }; } };
    assert.equal((await saveAs({ id: 'old-one' }, undefined, 'second.stratum.yaml')).status, 409);
    assert.equal(existsSync(join(pipelines, 'second.stratum.yaml')), false);
  });
});

describe('a template saved in the old form', { skip: !engineDist && 'no built Stratum engine' }, () => {
  const file = () => join(pipelines, 'old.stratum.yaml');
  beforeEach(() => writeFileSync(file(), OLD));

  test('is listed, and the engine accepts what a start sends', async () => {
    assert.equal((await templates())[0].label, 'Old: one');
    assert.equal(startAnswer(OLD), 'accepted');
    assert.equal(readFileSync(file(), 'utf8'), OLD);
  });
  test('approved from a draft: the approved copy is in the good form, the file is as it was', async () => {
    const [row] = await templates();
    const draft = (await post('/api/pipeline/draft', { templateId: 'old-one', templateRevision: row.revision })).data;
    const answer = await post('/api/pipeline/draft/approve', { draftId: draft.draftId, revision: row.revision });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.equal(answer.data.checked, true);
    const approved = readFileSync(answer.data.specPath, 'utf8');
    const verdict = validateSpec(YAML.parse(approved));
    assert.ok(verdict.ok, JSON.stringify(verdict.errors));
    assert.match(approved, /^# metadata:\n#   id: "old-one"\n#   label: "Old: one"\n#   estimated_minutes: 5\n/);
    assert.match(approved, /# written by hand/);
    assert.match(approved, /# what this step is for/);
    assert.equal(readFileSync(file(), 'utf8'), OLD);
  });
  test('an ordinary edit saves, and leaves the catalogue data where the person has it', async () => {
    const model = specToModel(YAML.parse(OLD)); model.flows[0].steps[0].intent = 'Collect it';
    const { hash } = await (await fetch(url + '/api/pipeline/spec?file=old.stratum.yaml')).json();
    const answer = await post('/api/pipeline/save', { file: 'old.stratum.yaml', model, flowName: 'main', baseHash: hash });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.equal(answer.data.checked, true);
    const text = readFileSync(file(), 'utf8');
    assert.equal(text.slice(0, text.indexOf('version:')), OLD.slice(0, OLD.indexOf('version:')));
    assert.match(text, /Collect it/);
  });
});
