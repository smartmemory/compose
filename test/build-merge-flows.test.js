/** Delivery checks through Compose and Stratum, with real disposable projects. No step requests a model. */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import YAML from 'yaml';
import { project, put, read, git } from './helpers/build-work.js';
import { listWork } from '../lib/build-work/record.js';
import { runBuild } from '../lib/build.js';
import { runBuildAll } from '../lib/build-all.js';
import { TS_MCP_BIN } from './helpers/stratum-test-bin.js';

process.env.NODE_ENV = 'test';
const options = { timeout: 60000, skip: !existsSync(TS_MCP_BIN) && 'Stratum unavailable' };
const code = 'SAVE-1';
const head = root => git(root, 'rev-parse', 'HEAD');

// A deterministic step writes a real change before the built-in ship action.
function sample(t, template) {
  const cwd = project(t);
  const bug = template === 'bug-fix';
  const featureCode = bug ? 'BUG-' + code : code;
  const flow = bug ? 'bug_fix' : 'build';
  const output = { status: 'closed', children: [], reason: 'saved' };
  const spec = { version: 1, contracts: { Written: { status: 'string', children: 'string[]', reason: 'string' }, PhaseResult: {
    phase: 'string', artifact: 'string', summary: 'string', outcome: 'string', files_changed: 'string[]?', commit_hash: 'string?',
  } }, flows: { entry: flow, [flow]: {
    input: bug ? { task: 'string' } : { featureCode: 'string?', description: 'string?', implementer_agent: 'string?', reviewer_agent: 'string?' },
    output: { from: '${ship.output}', contract: 'PhaseResult' },
    steps: [
      { id: 'write', evaluate: { command: "cat > saved.txt && printf '%s' '" + JSON.stringify(output) + "'",
        in: bug ? '${input.task}' : '${input.featureCode}', timeout_ms: 20000 }, out: 'Written' },
      { id: 'ship', agent: 'claude', after: ['write'], do: 'ship', out: 'PhaseResult', attempts: 1 },
    ],
  } } };
  put(cwd, 'pipelines/' + template + '.stratum.yaml', YAML.stringify(spec));
  put(cwd, '.compose/compose.json', JSON.stringify({ version: 2, workspaceId: 'test-delivery', capabilities: { stratum: true, lifecycle: true } }));
  put(cwd, '.compose/data/settings.json', JSON.stringify({ policies: { ship_gate: 'skip' } }));
  put(cwd, 'ROADMAP.md', '# Roadmap\n\n## Phase 1\n\n### SAVE-1 — Save a file\n**Status:** PLANNED\n');
  if (bug) put(cwd, 'docs/bugs/' + featureCode + '/description.md', 'Save a file');
  else put(cwd, 'docs/features/' + code + '/feature.json', JSON.stringify({ code, status: 'PLANNED', phase: 'Phase 1', description: 'Save a file',
    estimateSource: 'escalated', triageTier: 4, lane: 'complex', complexity: 'XL',
    profile: { needs_prd: true, needs_architecture: true, needs_verification: true, needs_report: true } }));
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-qm', 'project');
  const old = process.env.STRATUM_STATE_ROOT;
  process.env.STRATUM_STATE_ROOT = join(cwd, '.compose/data/engine');
  t.after(() => { if (old === undefined) delete process.env.STRATUM_STATE_ROOT; else process.env.STRATUM_STATE_ROOT = old; });
  return { cwd, featureCode, before: head(cwd) };
}

for (const kind of ['build', 'build-quick', 'bug-fix', 'Build all']) {
  test(kind + ' retains the exact change without a test command and leaves the receiving branch alone', options, async t => {
    const sweep = kind === 'Build all';
    const template = sweep ? 'build' : kind;
    const { cwd, featureCode, before } = sample(t, template);
    if (sweep) {
      const result = await runBuildAll({ cwd, features: [code] });
      assert.deepEqual(result.built, []);
      assert.ok([...result.failed, ...result.skipped].includes(code));
    } else {
      await assert.rejects(runBuild(featureCode, { cwd, template, description: 'Save a file', skipTriage: true,
        mode: kind === 'bug-fix' ? 'bug' : 'feature', gateOpts: { nonInteractive: true } }), /no tests ran/i);
    }
    assert.equal(head(cwd), before);
    const [receipt] = listWork(cwd);
    assert.equal(receipt?.hold?.withoutTests, 'no-command', receipt?.reason);
    assert.equal(receipt.hold.commit, head(receipt.cwd));
    assert.equal(receipt.testProof.commit, receipt.hold.commit);
    assert.equal(receipt.phase, 'retained');
    assert.equal(receipt.delivery, undefined);
    assert.match(read(receipt.cwd, 'saved.txt'), /Save a file|SAVE-1/);
  });
}
