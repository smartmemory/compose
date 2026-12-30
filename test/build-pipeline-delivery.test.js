/** Run the bundled workflows all the way to the receiving branch. Only the model calls are local stand-ins. */
import './helpers/own-port.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBuild } from '../lib/build.js';
import { listWork } from '../lib/build-work/record.js';
import { project, git, put, read } from './helpers/build-work.js';
import { runBuildWithAgentFactory } from './helpers/ts-agent-harness.js';

process.env.NODE_ENV = 'test';
const code = 'TOTAL-1';
const root = 'docs/features/' + code;
const current = 'Add a CHANGELOG.md entry for ${input.featureCode}. Compose maintains the roadmap and feature records.';
const previous = 'Update CHANGELOG.md and ROADMAP.md for ${input.featureCode}.';
const lenses = ['diff-quality', 'contract-compliance', 'debug-discipline'];
const suite = "import { test, expect } from 'vitest';\nimport { total } from './total.js';\ntest('adds two', () => expect(total(2)).toBe(4));\n";
const runner = fileURLToPath(new URL('../node_modules/.bin/vitest', import.meta.url));
const run = dir => execFileSync(runner, ['run', '--maxWorkers=1'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });

function setup(t, template, customize) {
  const cwd = project(t);
  const name = 'pipelines/' + template;
  const pipeline = name + '.stratum.yaml';
  const shipped = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const source = customize(shipped(pipeline));
  put(cwd, pipeline, source);
  if (template !== 'bug-fix') put(cwd, name + '.profiles.json', shipped(name + '.profiles.json'));
  put(cwd, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'test-delivery', capabilities: { stratum: true, lifecycle: true } }));
  put(cwd, '.compose/data/settings.json', JSON.stringify({ policies: {
    design_gate: 'flag', plan_gate: 'flag', execute_merge: 'flag', review_lenses_gate: 'flag', ship_gate: 'flag',
  } }));
  if (template === 'bug-fix') put(cwd, 'docs/bugs/BUG-TOTAL-1/description.md', 'Wrong sum');
  else put(cwd, root + '/feature.json', JSON.stringify({ code, description: 'Add two', phase: 'Phase 1', status: 'PLANNED' }));
  put(cwd, 'ROADMAP.md', '# Roadmap\n\n## Phase 1\n\n### TOTAL-1 - Add two\n');
  put(cwd, 'total.js', 'export const total = n => n + 1;\n');
  put(cwd, 'package.json', JSON.stringify({ type: 'module', devDependencies: { vitest: '*' } }));
  mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true });
  symlinkSync(runner, join(cwd, 'node_modules/.bin/vitest'));
  symlinkSync(fileURLToPath(new URL('../node_modules/vitest', import.meta.url)), join(cwd, 'node_modules/vitest'));
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'project before the build');
  return { cwd, pipeline, source };
}

function reproduce(dir) {
  put(dir, 'total.test.js', suite);
  const result = spawnSync(runner, ['run', '--maxWorkers=1'], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stdout + result.stderr, /expected 3 to be 4/i);
}

function documents(dir, intent) {
  assert.match(intent, /CHANGELOG\.md/);
  put(dir, 'CHANGELOG.md', '## Unreleased\n\n- Add two.\n');
  if (/Update .*ROADMAP\.md/i.test(intent)) put(dir, 'ROADMAP.md', '# Roadmap\n\nTOTAL-1 COMPLETE\n');
  return { phase: 'docs', artifact: 'CHANGELOG.md', outcome: 'complete', summary: 'Documented the sum' };
}

function answer(dir, prompt, visited) {
  const intent = prompt.match(/## Intent\n([\s\S]+?)(?:\n## |$)/)?.[1] ?? prompt;
  const step = prompt.match(/step "([^"]+)"/)?.[1];
  visited.add(step);
  const done = { phase: step, summary: 'Checked the sum', outcome: 'complete' };
  if (/Implement the task described by/.test(intent)) {
    reproduce(dir);
    put(dir, 'total.js', 'export const total = n => n + 2;\n');
    run(dir);
    return { outcome: 'complete', summary: 'Added two', files_changed: ['total.js', 'total.test.js'] };
  }
  if (/Run the review lens|Review the implementation|canonical ReviewResult/.test(intent)) {
    return { clean: true, summary: 'Sum correct', findings: [], meta: {}, lenses_run: lenses, auto_fixes: [], asks: [] };
  }
  if (/Run the project test suite|Run the full test suite/.test(intent)) {
    run(dir);
    return { passing: true, summary: 'The sum passes', failures: [] };
  }
  if (step === 'docs') return documents(dir, intent);
  if (step === 'explore_design' || ['plan', 'blueprint', 'prd', 'architecture', 'report'].includes(step)) {
    const artifact = root + '/' + (step === 'explore_design' ? 'design' : step) + '.md';
    put(dir, artifact, '# Add two\n\ntotal.js:1\n');
    const explorations = ['current sum', 'tests'].map(focus => ({ focus, findings: 'Adds one', files_examined: ['total.js'] }));
    return { ...done, artifact, ...(step === 'explore_design' && /explorations entry/.test(intent) && { explorations }) };
  }
  if (step === 'verification') return { ...done, artifact: root + '/blueprint.md' };
  if (step === 'decompose') return { tasks: [{ id: 'sum', description: 'Add two', files_owned: ['total.js', 'total.test.js'], files_read: [], depends_on: [] }] };
  if (step === 'review_triage') return { tasks: lenses.map(id => ({ id, lens_name: id, lens_focus: 'addition', confidence_gate: 80, exclusions: [] })) };
  if (step === 'test_review') return done;
  return bugStep(dir, step, done);
}

function bugStep(dir, step, done) {
  if (step === 'reproduce') { reproduce(dir); return done; }
  if (step === 'diagnose') {
    const trace_evidence = ['2', '5'].map(n => {
      const js = 'import {total} from "./total.js"; console.log(total(' + n + '))';
      const actual_output = execFileSync(process.execPath, ['--input-type=module', '-e', js], { cwd: dir, encoding: 'utf8' });
      return { command: 'node -e ' + js, actual_output, conclusion: 'Adds one instead of two' };
    });
    return { trace_evidence, root_cause: 'Wrong constant', affected_layers: ['core'], scope_hint: 'single', summary: 'Adds one' };
  }
  if (step === 'bisect') return { skipped: true, bisect_commit: '', estimate_minutes: 0, log_path: '', summary: 'No prior test' };
  if (step === 'scope_check') return { scope: 'single', references_found: [], repos_scanned: 1, references_count: '0', summary: 'One file' };
  if (step === 'fix') { put(dir, 'total.js', 'export const total = n => n + 2;\n'); return { ...done, references_addressed: '0' }; }
  if (step === 'verify') { run(dir); return done; }
  if (step === 'retro_check') return { fix_chains: [], attempt_count: 1, escalation: false, discipline_score: 100, summary: 'One fix' };
  throw new Error('Unexpected dispatch ' + step);
}

async function build(t, template, customize = text => text) {
  const { cwd, pipeline, source } = setup(t, template, customize);
  const consumerArtifactsRoot = mkdtempSync(join(tmpdir(), 'compose-delivery-check-'));
  t.after(() => rmSync(consumerArtifactsRoot, { recursive: true, force: true }));
  const visited = new Set();
  const bug = template === 'bug-fix';
  const connectorFactory = (_, { cwd: dir }) => ({
    async *run(prompt) {
      assert.notEqual(dir, cwd);
      yield { type: 'assistant', content: JSON.stringify(answer(dir, prompt, visited)) };
    }, interrupt() {}, get isRunning() { return false; },
  });
  const result = await runBuildWithAgentFactory(runBuild, bug ? 'BUG-TOTAL-1' : code, {
    cwd, template, description: 'Add two', skipTriage: true, preMergeGate: [], connectorFactory, consumerArtifactsRoot,
    gateOpts: { nonInteractive: true }, ...(bug && { mode: 'bug' }),
  });
  assert.equal(read(cwd, pipeline), source, 'a build never changes the project workflow');
  const [work] = listWork(cwd);
  return { cwd, work, visited, result };
}

for (const [label, template, customize] of [
  ['shipped quick', 'build-quick'], ['earlier project copy', 'build-quick', text => text.replace(current, previous)],
  ['full', 'build'], ['bug fix', 'bug-fix'],
]) test(label + ' delivers the tested change without telling agents to modify project records', { timeout: 90000 }, async t => {
  const { cwd, work, visited, result } = await build(t, template, customize);
  assert.equal(result.status, 'complete', work?.reason ?? result.failureReason);
  assert.equal(work.delivery.commit, git(cwd, 'rev-parse', 'HEAD'));
  assert.equal(work.ready.testsAttested, 'passed');
  assert.ok(work.delivery.files.includes('total.js'));
  assert.ok(work.delivery.files.includes('total.test.js'));
  assert.ok(!work.delivery.files.includes('ROADMAP.md'));
  assert.equal(existsSync(work.root), false);
  if (template !== 'bug-fix') {
    assert.ok(visited.has('docs'));
    assert.match(read(cwd, 'CHANGELOG.md'), /Add two/);
  }
});

test('a custom instruction is preserved and its unexpected roadmap change stays in the private copy', { timeout: 90000 }, async t => {
  const { cwd, work, result } = await build(t, 'build-quick', text => text.replace(current, previous)
    .replace(previous, 'Update CHANGELOG.md and the custom ROADMAP.md for ${input.featureCode}.'));
  assert.equal(result.status, 'failed');
  assert.equal(work.phase, 'retained');
  assert.match(work.reason, /Compose maintains these project records.*ROADMAP\.md/);
  assert.match(read(work.cwd, 'ROADMAP.md'), /TOTAL-1 COMPLETE/);
  assert.doesNotMatch(read(cwd, 'ROADMAP.md'), /TOTAL-1 COMPLETE/);
  assert.equal(git(cwd, 'rev-parse', 'HEAD'), work.base);
});
