/**
 * GET /api/pipeline/runners: which runner, account, model and tools each step of a saved workflow would use
 * (COMP-ROOM-FLEET, B-RC). Stratum's answer is a stand-in here, what Compose asks for is the subject.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import express from 'express';
import { attachPipelineRoutes } from '../server/pipeline-routes.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const validate = new Ajv({ strict: false }).compile(JSON.parse(readFileSync(join(ROOT, 'contracts/pipeline-runners.schema.json'), 'utf8')));
const AT = '2026-12-24T12:00:00.000Z';
const KEYS = ['runner', 'account', 'protocol', 'model', 'effort', 'tools', 'access', 'network', 'approval'];
const FLOW = `version: 1
flows:
  entry: main
  main:
    input:
      reviewer_agent: string
    steps:
      - id: write
        do: "Write it"
        agent: codex
      - id: bare
        do: "No agent written"
        after: [write]
      - id: saved
        do: "Has a saved profile"
        agent: claude
        after: [bare]
      - id: chosen
        do: "Agent comes at the start"
        agent: "$.input.reviewer_agent"
        after: [saved]
      - id: many
        after: [chosen]
        fanout:
          over: "$.input.items"
          isolation: none
          steps:
            - agent: claude
              do: "Look"
            - agent: codex
              do: "Look again"
      - id: gate
        after: [many]
        gate:
          kind: human
`;

let root;
let server;
let base;
let asked;
let answer;
const facts = () => ({ ...Object.fromEntries(KEYS.map((key) => [key, { value: 'unknown', reason: 'Nobody recorded it.' }])), lookedUpAt: AT });
const working = (request) => ({ lookedUpAt: AT, steps: request.steps.map(({ id }) => ({ id, facts: facts() })) });
const get = async (file) => {
  const response = await fetch(`${base}/api/pipeline/runners?file=${encodeURIComponent(file)}`);
  return { status: response.status, data: await response.json() };
};

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'pipeline-runners-'));
  mkdirSync(join(root, 'pipelines'));
  writeFileSync(join(root, 'pipelines/try.stratum.yaml'), FLOW);
  writeFileSync(join(root, 'pipelines/try.profiles.json'), JSON.stringify({ saved: 'claude:read-only-reviewer:fast' }));
  writeFileSync(join(root, 'pipelines/old.stratum.yaml'), 'version: "0.3"\nflows: {}\n');
  writeFileSync(join(root, 'pipelines/odd.stratum.yaml'), FLOW.replace('agent: codex', 'agent: sk-notarealkey0000'));
  writeFileSync(join(root, 'outside.stratum.yaml'), FLOW);
  symlinkSync(join(root, 'outside.stratum.yaml'), join(root, 'pipelines/link.stratum.yaml'));
  const app = express();
  attachPipelineRoutes(app, {
    broadcastMessage: () => {}, scheduleBroadcast: () => {}, getDataDir: () => root,
    getPipelinesDir: () => join(root, 'pipelines'),
    queryRunners: async (request) => { asked.push(request); return answer(request); },
  });
  server = createServer(app);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(root, { recursive: true, force: true }); });

describe('GET /api/pipeline/runners', () => {
  test('answers every step, says which file version it read, and keeps to the contract', async () => {
    asked = []; answer = working;
    const { status, data } = await get('try.stratum.yaml');
    assert.equal(status, 200);
    assert.ok(validate(data), JSON.stringify(validate.errors));
    assert.equal(data.hash, createHash('sha256').update(FLOW).digest('hex'));
    assert.equal(data.lookedUpAt, AT);
    assert.deepEqual(Object.keys(data.flows.main), ['write', 'bare', 'saved', 'chosen', 'many', 'gate']);
    assert.equal(data.flows.main.many.length, 2);
    assert.equal(data.flows.main.chosen[0].facts, null);
    assert.equal(data.flows.main.chosen[0].note, 'The agent is chosen when the workflow starts.');
    assert.equal(data.flows.main.gate[0].note, 'A person decides here, no agent runs.');
  });

  test('asks once, for the project, with what Compose would hand each step and where it is set', async () => {
    asked = []; answer = working;
    await get('try.stratum.yaml');
    assert.equal(asked.length, 1);
    assert.equal(asked[0].cwd, root);
    const [write, bare, saved, look, again] = asked[0].steps;
    assert.deepEqual([write.agent, write.sandboxMode, write.from], ['codex', 'workspace-write', { runner: 'flow' }]);
    assert.deepEqual([bare.agent, bare.from], ['claude', { runner: 'default' }]);
    assert.equal(saved.agent, 'claude');
    assert.ok(saved.model, 'the profile names a model');
    assert.ok(saved.allowedTools.length > 0 && !saved.allowedTools.includes('Edit'));
    assert.deepEqual([saved.from.runner, saved.from.model, saved.from.tools], ['profile', 'profile', 'profile']);
    assert.equal(look.exactTools, true);
    assert.deepEqual([again.agent, again.sandboxMode, again.from.access], ['codex', 'read-only', 'flow']);
  });

  test('says why when Stratum cannot look it up, instead of failing or guessing', async () => {
    asked = []; answer = () => ({ error: { code: 'UNKNOWN', message: 'secret stderr' } });
    const { status, data } = await get('try.stratum.yaml');
    assert.equal(status, 200);
    assert.ok(validate(data), JSON.stringify(validate.errors));
    assert.equal(data.lookedUpAt, null);
    assert.deepEqual(data.flows, {});
    assert.match(data.why, /Updating Stratum may help/);
    assert.ok(!JSON.stringify(data).includes('secret'));
  });

  test('an older format and an agent nobody knows are not asked and not repeated', async () => {
    asked = []; answer = working;
    assert.match((await get('old.stratum.yaml')).data.why, /older format/);
    const odd = await get('odd.stratum.yaml');
    assert.equal(odd.status, 200);
    assert.match(odd.data.why, /cannot be read/);
    assert.ok(!JSON.stringify(odd.data).includes('sk-notarealkey0000'));
    assert.equal(asked.length, 0);
  });

  test('reads only workflow files of the pipelines folder', async () => {
    asked = []; answer = working;
    assert.equal((await get('../outside.stratum.yaml')).status, 400);
    assert.equal((await get('try.profiles.json')).status, 400);
    assert.equal((await get('link.stratum.yaml')).status, 400);
    assert.equal((await get('gone.stratum.yaml')).status, 404);
    assert.equal(asked.length, 0);
  });

  test('every shipped workflow of the current format can be looked up', async () => {
    const { stagesOf } = await import('../server/pipeline-runner-facts.js');
    const { loadPipelineProfiles } = await import('../lib/build.js');
    for (const name of ['bug-fix', 'build-quick', 'build', 'coverage-sweep', 'gsd', 'new', 'plan', 'review-fix']) {
      const path = join(ROOT, 'pipelines', `${name}.stratum.yaml`);
      const rows = stagesOf(readFileSync(path, 'utf8'), loadPipelineProfiles(path));
      assert.ok(rows.length > 0, name);
      assert.ok(rows.every((row) => row.request || row.note), name);
    }
  });
});
