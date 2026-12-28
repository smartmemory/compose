/**
 * COMP-V2-ACCEPTANCE-FIXES-1 A05-N9: a save of the whole file (the YAML pane, a chat proposal) writes EVERYTHING the person
 * changed, or refuses it with the place. "Saved" for a change that is not in the file is the fault this file is about.
 * Every field of a version 1 workflow (stratum ts/src/ir/schema.ts) has a row in CHANGES.
 */
import './helpers/git-env-scrub.js';
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';
import { createEngineCheck } from '../server/pipeline-check.js';
import { resolveStratumEngineDist } from '../server/stratum-spec-routes.js';
import { modelToYamlObject, specToModel } from '../src/lib/pipeline-model.js';
import { paneLoss } from '../src/components/vision/pipeline-pane-losses.js';

const FILE = 'demo.stratum.yaml';
const TEXT = `# metadata:
#   id: demo
version: 1 # the format
contracts:
  Note: { text: string, ok: boolean }
  Notes: { items: "string[]" }
flows:
  # where a run starts
  entry: main
  main:
    # what a run may cost
    budget: { usd: 5, tokens: 1000, dispatches: 10, ms: 60000 }
    max_rounds: 3 # not more
    input: { topic: string }
    carry:
      feedback: { initial: "\${input.topic}", on_revise: { ok_gate: "\${collect.output.text}" } }
    output: { from: "\${join.output}", contract: Note }
    steps:
      - id: collect # first
        do: "Collect \${input.topic}"
        agent: claude
        out: Note
        attempts: 2
        budget: { usd: 1 }
        ensure:
          - expr: "result.ok == true"
        iterate: { max: 2, until: "result.ok == true" }
      - id: shape
        after: [collect]
        when: "result.collect.ok"
        set: { text: "result.collect.text", ok: "result.collect.ok" }
        out: Note
      - id: ok_gate
        after: [shape]
        gate: { on_approve: helper, on_revise: collect, on_kill: null, max_rounds: 2 }
      - id: helper
        after: [ok_gate]
        run: side
        with: { topic: "\${input.topic}" }
      - id: check
        after: [helper]
        evaluate: { command: "true", timeout_ms: 1000 }
        out: Note
      - id: join
        after: [check]
        do: "Join \${collect.output.text}"
        out: Note
  # a second flow
  side:
    input: { topic: string }
    output: { from: "\${only.output}", contract: Note }
    steps:
      - id: only
        do: "Do \${input.topic}"
        out: Note
`;
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const step = (s, id, flow = 'main') => s.flows[flow].steps.find((x) => x.id === id);

/** [what the person changes in the pane, the change] */
const CHANGES = [
  ['version', (s) => { s.version = 2; }],
  ['flows.entry', (s) => { s.flows.entry = 'side'; }],
  // the engine allows gates, runs and carry in the first flow only
  ['flows.entry, the old first flow made plain', (s) => { s.flows.entry = 'side'; s.flows.main = structuredClone(s.flows.side); }],
  ['flow budget: one value', (s) => { s.flows.main.budget.usd = 9; }],
  ['flow budget: a key removed', (s) => { delete s.flows.main.budget.ms; }],
  ['flow budget: removed', (s) => { delete s.flows.main.budget; }],
  ['flow budget: added', (s) => { s.flows.side.budget = { usd: 2 }; }],
  ['flow max_rounds: changed', (s) => { s.flows.main.max_rounds = 7; }],
  ['flow max_rounds: removed', (s) => { delete s.flows.main.max_rounds; }],
  ['flow max_rounds: added', (s) => { s.flows.side.max_rounds = 1; }],
  ['flow carry: changed', (s) => { s.flows.main.carry.feedback.on_revise.ok_gate = '${input.topic}'; }],
  ['flow carry: removed', (s) => { delete s.flows.main.carry; }],
  ['flow input: field added', (s) => { s.flows.main.input.more = 'string'; }],
  ['flow input: field removed', (s) => { delete s.flows.main.input.topic; }],
  ['flow output.from', (s) => { s.flows.main.output.from = '${collect.output}'; }],
  ['flow output.contract', (s) => { s.flows.main.output.contract = 'Notes'; }],
  ['flow output: removed', (s) => { delete s.flows.main.output; }],
  ['contract field: changed', (s) => { s.contracts.Notes.items = 'string'; }],
  ['contract: added', (s) => { s.contracts.More = { a: 'string' }; }],
  ['contract: removed', (s) => { delete s.contracts.Notes; }],
  ['contract named TaskGraph', (s) => { s.contracts.TaskGraph = { a: 'string' }; }],
  ['flow: added', (s) => { s.flows.third = { ...structuredClone(s.flows.side), budget: { usd: 1 }, max_rounds: 2 }; }],
  ['flow: removed', (s) => { delete s.flows.side; s.flows.main.steps = s.flows.main.steps.filter((x) => x.id !== 'helper');
    step(s, 'ok_gate').gate.on_approve = 'check'; step(s, 'check').after = ['ok_gate']; }],
  ['flow: renamed', (s) => { s.flows.beside = s.flows.side; delete s.flows.side; step(s, 'helper').run = 'beside'; }],
  ['a field nobody knows, top level', (s) => { s.colour = 'red'; }],
  ['a field nobody knows, flow', (s) => { s.flows.main.colour = 'red'; }],
  ['a field nobody knows, step', (s) => { step(s, 'join').colour = 'red'; }],
  ['step id', (s) => { step(s, 'only', 'side').id = 'single'; s.flows.side.output.from = '${single.output}'; }],
  ['step after', (s) => { step(s, 'join').after = ['check', 'helper']; }],
  ['step when', (s) => { step(s, 'shape').when = 'result.collect.ok == false'; }],
  ['step do', (s) => { step(s, 'join').do = 'Join it'; }],
  ['step set', (s) => { step(s, 'shape').set.text = 'input.topic'; }],
  ['step agent: changed', (s) => { step(s, 'collect').agent = 'codex'; }],
  ['step agent: removed', (s) => { delete step(s, 'collect').agent; }],
  ['step out', (s) => { step(s, 'join').out = 'Notes'; s.flows.main.output.contract = 'Notes'; }],
  ['step ensure: changed', (s) => { step(s, 'collect').ensure = [{ file_exists: 'a.md' }]; }],
  ['step ensure: removed', (s) => { delete step(s, 'collect').ensure; }],
  ['step attempts', (s) => { step(s, 'collect').attempts = 4; }],
  ['step iterate', (s) => { step(s, 'collect').iterate.max = 5; }],
  ['step budget', (s) => { step(s, 'collect').budget = { tokens: 7 }; }],
  ['step on_fail', (s) => { step(s, 'join').on_fail = 'collect'; }],
  ['step gate', (s) => { step(s, 'ok_gate').gate.max_rounds = 5; }],
  ['step fanout', (s) => { Object.assign(step(s, 'join'), { do: undefined, out: undefined }); step(s, 'join').fanout = { over: '${collect.output}',
    steps: [{ do: 'x', out: 'Note' }], concurrency: 1, isolation: 'none', require: 'all', merge: 'sequential' };
    s.flows.main.output.from = '${collect.output}'; }],
  ['step run', (s) => { step(s, 'helper').run = 'main'; }],
  ['step with', (s) => { step(s, 'helper').with.topic = 'fixed'; }],
  ['step evaluate', (s) => { step(s, 'check').evaluate.timeout_ms = 5; }],
  ['step added', (s) => { s.flows.side.steps.push({ id: 'more', after: ['only'], do: 'More', out: 'Note' }); }],
  ['step removed', (s) => { s.flows.side.steps = []; }],
  ['steps in another order', (s) => { s.flows.main.steps.reverse(); }],
];

const engineDist = process.env.COMPOSE_TEST_STRATUM_DIST || resolveStratumEngineDist();
let root, pipelines, server, url, client;
const file = () => join(pipelines, FILE);
const read = () => readFileSync(file(), 'utf8');
const post = async (path, body) => {
  const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const plain = (value) => JSON.parse(JSON.stringify(value));
/** What the pane does with a changed text: refuse it (status 'pane'), or make it a model again and save it whole. */
function paneSave(change, extra = {}, text = TEXT) {
  const spec = plain(modelToYamlObject(specToModel(YAML.parse(text))));
  change(spec);
  const wanted = plain(spec);
  const error = paneLoss(YAML.stringify(wanted), wanted);
  if (error) return Promise.resolve({ status: 'pane', data: { error }, wanted });
  return post('/api/pipeline/save', { file: FILE, model: specToModel(plain(spec)), wholeSpec: true, baseHash: sha256(read()), ...extra })
    .then((answer) => ({ ...answer, wanted }));
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'pipeline-every-field-'));
  pipelines = join(root, 'pipelines');
  mkdirSync(pipelines);
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  attachPipelineRoutes(app, { broadcastMessage() {}, scheduleBroadcast() {}, getDataDir: () => join(root, 'data'), getPipelinesDir: () => pipelines,
    stratumClient: { validate: (text) => client.validate(text) } });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  for (const name of readdirSync(pipelines)) rmSync(join(pipelines, name));
  writeFileSync(file(), TEXT);
});

/** One row per change: what the answer said and what the file holds. */
async function tryAll() {
  const rows = [];
  for (const [name, change] of CHANGES) {
    writeFileSync(file(), TEXT);
    const { status, data, wanted } = await paneSave(change);
    let kept = true;
    try { assert.deepEqual(YAML.parse(read()), wanted); } catch { kept = false; }
    rows.push({ name, status, kept, untouched: read() === TEXT, error: data.error });
  }
  return rows;
}
const silent = (rows) => rows.filter((r) => (r.status === 200 ? !r.kept : !r.untouched)).map((r) => r.name);

describe('a save of the whole file', () => {
  test('no field is dropped behind a "Saved", whatever the check says of it', async () => {
    client = { validate: async () => ({ valid: true }) };
    const rows = await tryAll();
    assert.deepEqual(silent(rows), [], 'answered Saved, not in the file');
    assert.deepEqual(rows.filter((r) => r.status !== 200).map((r) => r.name), ['version', 'contract named TaskGraph'], 'refused before the check');
    for (const r of rows.filter((x) => x.status !== 200)) assert.match(r.error, /your text is still here/);
  });

  test('with the engine: saved is in the file, refused leaves the file and names a place', { skip: !engineDist && 'no built Stratum engine' }, async (t) => {
    client = createEngineCheck({ engineDist });
    const rows = await tryAll();
    for (const r of rows) t.diagnostic(`${r.name} | ${r.status === 200 ? 'written' : `refused: ${r.error}`}`);
    assert.deepEqual(silent(rows), []);
    for (const name of ['flows.entry, the old first flow made plain', 'flow budget: one value', 'flow max_rounds: changed', 'flow carry: changed', 'flow: removed', 'flow: renamed', 'flow: added'])
      assert.equal(rows.find((r) => r.name === name).status, 200, `${name}: ${rows.find((r) => r.name === name).error}`);
  });

  test('the route itself refuses the name of the built-in contract, for whoever sends it', async () => {
    client = { validate: async () => ({ valid: true }) };
    const model = specToModel({ ...YAML.parse(TEXT), contracts: { TaskGraph: { a: 'string' } } });
    const answer = await post('/api/pipeline/save', { file: FILE, model, wholeSpec: true, baseHash: sha256(read()) });
    assert.equal(answer.status, 422);
    assert.match(answer.data.error, /TaskGraph.*another name/);
    assert.equal(read(), TEXT);
  });

  test('a save that says "whole" without the whole workflow changes nothing', async () => {
    client = { validate: async () => ({ valid: true }) };
    const model = specToModel(YAML.parse(TEXT));
    for (const part of [{ ...model, _doc: undefined }, { ...model, _doc: {} }, { ...model, flows: model.flows.slice(1) }]) {
      const answer = await post('/api/pipeline/save', { file: FILE, model: part, wholeSpec: true, baseHash: sha256(read()) });
      assert.equal(answer.status, 400);
      assert.equal(read(), TEXT);
    }
  });

  test('comments around a changed value stay', async () => {
    client = { validate: async () => ({ valid: true }) };
    const answer = await paneSave((s) => { s.flows.main.budget.usd = 9; s.flows.main.max_rounds = 7; s.flows.entry = 'side'; });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    for (const comment of ['# metadata:', '#   id: demo', '# the format', '# where a run starts', '# what a run may cost', '# not more', '# first', '# a second flow'])
      assert.ok(read().includes(comment), `${comment} in:\n${read()}`);
    assert.match(read(), /budget: \{ usd: 9, tokens: 1000, dispatches: 10, ms: 60000 \}/);
  });

  test('the catalogue comment stays when the first line goes', async () => {
    client = { validate: async () => ({ valid: true }) };
    const { version, ...rest } = YAML.parse(TEXT);
    assert.equal(version, 1);
    const answer = await post('/api/pipeline/save', { file: FILE, model: specToModel(rest), wholeSpec: true, baseHash: sha256(read()) });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.match(read(), /^# metadata:\n#   id: demo\n/);
  });

  test('a workflow of functions only does not get a flow it never had', async () => {
    client = null;
    const text = 'functions:\n  a:\n    mode: gate\n';
    writeFileSync(file(), text);
    const answer = await post('/api/pipeline/save', { file: FILE, model: specToModel(YAML.parse(text)), wholeSpec: true, baseHash: sha256(text) });
    assert.equal(answer.status, 200, JSON.stringify(answer.data));
    assert.deepEqual(YAML.parse(read()), YAML.parse(text));
  });

  test('a block the file uses in two places: refused with the place, the file stays', async () => {
    client = { validate: async () => ({ valid: true }) };
    const text = TEXT.replace('budget: { usd: 5,', 'budget: &money { usd: 5,').replace('  side:\n', '  side:\n    budget: *money\n');
    writeFileSync(file(), text);
    const answer = await paneSave((s) => { s.flows.main.budget.usd = 9; }, {}, text);
    if (answer.status === 200) assert.deepEqual(YAML.parse(read()), answer.wanted);
    else { assert.equal(answer.status, 422); assert.match(answer.data.error, /budget/); assert.equal(read(), text); }
  });
});
