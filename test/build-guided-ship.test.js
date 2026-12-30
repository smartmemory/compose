/** A guided build merges only what its ship step saved. When that failed, the copy stays and says why. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runGsd } from '../lib/gsd.js';
import { listWork } from '../lib/build-work/record.js';
import { runGsdWithAgentFactory } from './helpers/ts-agent-harness.js';
import { git, put, read, testedProject } from './helpers/build-work.js';

const CODE = 'GUIDED-1';
const BLUEPRINT = [
  '# GUIDED-1: Blueprint', '', '## File Plan', '', '| File | Action | Purpose |', '|---|---|---|', '| \x60lib/bar.js\x60 | new | Bar |', '',
  '## Boundary Map', '', '### S01: Bar', '', 'File Plan: \x60lib/bar.js\x60 (new)', '', 'Produces:', '  lib/bar.js → bar (function)', '', 'Consumes: nothing', '',
].join('\n');
const TASK = { id: 'T01', files_owned: ['lib/bar.js'], files_read: [], depends_on: [], description: 'bar' };

const agents = (_agent, { cwd }) => ({
  async *run(prompt) {
    let answer = { tasks: [TASK] };
    if (!/Decompose it into independent tasks/i.test(prompt)) {
      const result = '.compose/gsd/' + CODE + '/results/T01.json';
      put(cwd, 'lib/bar.js', '// bar\n');
      put(cwd, result, JSON.stringify({ status: 'passed', files_changed: ['lib/bar.js'], summary: 'done', produces: { bar: 'function' },
        gates: [{ command: 'true', status: 'pass', output: '' }], attempts: 1 }));
      answer = { outcome: 'complete', summary: 'done', files_changed: ['lib/bar.js', result] };
    }
    yield { type: 'assistant', content: JSON.stringify(answer) };
    yield { type: 'system', subtype: 'complete', agent: 'stub' };
  }, interrupt() {}, get isRunning() { return false; },
});

async function guided(t, { hook } = {}) {
  const root = testedProject(t);
  put(root, '.compose/compose.json', JSON.stringify({ version: 2, capabilities: { stratum: true } }));
  put(root, 'docs/features/' + CODE + '/blueprint.md', BLUEPRINT);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'case');
  if (hook) { put(root, '.git/hooks/pre-commit', hook); chmodSync(join(root, '.git/hooks/pre-commit'), 0o755); }
  const base = git(root, 'rev-parse', 'HEAD');
  let status, failure = '';
  try { ({ status } = await runGsdWithAgentFactory(runGsd, CODE, { cwd: root, connectorFactory: agents, gateCommands: ['true'], preMergeGate: ['true'] })); }
  catch (error) { failure = error.message; }
  return { root, base, status, failure, work: listWork(root)[0] };
}

test('a guided build whose commit Git refuses merges nothing, and its copy keeps the work and the reason', async t => {
  const run = await guided(t, { hook: '#!/bin/sh\necho "the linter says no" >&2\nexit 1\n' });
  assert.notEqual(run.status, 'complete');
  assert.equal(git(run.root, 'rev-parse', 'HEAD'), run.base);
  assert.equal(existsSync(join(run.root, 'lib/bar.js')), false);
  assert.equal(run.work.delivery, undefined);
  assert.equal(run.work.phase, 'retained');
  assert.equal(read(run.work.cwd, 'lib/bar.js'), '// bar\n');
  assert.match(JSON.stringify(run.work), /the linter says no/, run.failure);
});

test('the same build without the refusal is merged and its copy is gone', async t => {
  const run = await guided(t);
  assert.equal(run.status, 'complete', run.failure);
  assert.equal(read(run.root, 'lib/bar.js'), '// bar\n');
  assert.equal(run.work.delivery.commit, git(run.root, 'rev-parse', 'HEAD'));
  assert.equal(existsSync(run.work.root), false);
});

test('a guided build that is continued after a pause has the work from before the pause', async t => {
  const root = testedProject(t);
  put(root, '.compose/compose.json', JSON.stringify({ version: 2, capabilities: { stratum: true } }));
  put(root, 'docs/features/' + CODE + '/blueprint.md', BLUEPRINT.replace('| new | Bar |', '| new | Bar |\n| `lib/baz.js` | new | Baz |')
    .replace('Consumes: nothing\n', 'Consumes: nothing\n\n### S02: Baz\n\nFile Plan: `lib/baz.js` (new)\n\nProduces:\n  lib/baz.js → baz (function)\n\nConsumes:\n  from S01: lib/bar.js → bar\n'));
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'case');
  const second = { ...TASK, id: 'T02', files_owned: ['lib/baz.js'], files_read: ['lib/bar.js'], depends_on: ['T01'], description: 'baz' };
  const ran = [];
  let stuck = true;
  const both = (_agent, { cwd }) => ({
    async *run(prompt) {
      let answer = { tasks: [TASK, second] };
      const id = /results\/(T\d+)\.json/.exec(prompt)?.[1];
      if (!/Decompose it into independent tasks/i.test(prompt)) {
        ran.push(id);
        const file = id === 'T01' ? 'lib/bar.js' : 'lib/baz.js';
        if (id === 'T02' && stuck) for (let i = 0; i < 4; i++) yield { type: 'tool_use', tool: 'Edit', input: { file_path: file } };
        const result = '.compose/gsd/' + CODE + '/results/' + id + '.json';
        put(cwd, file, '// ' + id + '\n');
        put(cwd, result, JSON.stringify({ status: 'passed', files_changed: [file], summary: 'done', produces: { x: 'function' },
          gates: [{ command: 'true', status: 'pass', output: '' }], attempts: 1 }));
        answer = { outcome: 'complete', summary: 'done', files_changed: [file, result] };
      }
      yield { type: 'assistant', content: JSON.stringify(answer) };
      yield { type: 'system', subtype: 'complete', agent: 'stub' };
    }, interrupt() {}, get isRunning() { return false; },
  });
  const go = extra => runGsdWithAgentFactory(runGsd, CODE, { cwd: root, connectorFactory: both, gateCommands: ['true'], preMergeGate: ['true'], ...extra });
  assert.equal((await go()).status, 'stuck');
  const [paused] = listWork(root);
  assert.equal(paused.phase, 'paused', JSON.stringify(paused));
  stuck = false;
  ran.length = 0;
  // The pause of a build that still lives is not taken over. This one ended.
  const pause = '.compose/gsd/' + CODE + '/pause.json';
  put(root, pause, JSON.stringify({ ...JSON.parse(read(root, pause)), pid: 999999999 }));
  const result = await go({ resume: true });
  assert.equal(result.status, 'complete', JSON.stringify(result));
  assert.equal(read(root, 'lib/baz.js'), '// T02\n', JSON.stringify(ran));
  assert.equal(read(root, 'lib/bar.js'), '// T01\n', JSON.stringify(ran));
});
