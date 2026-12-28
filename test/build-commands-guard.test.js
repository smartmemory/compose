/** Commands nobody stands beside: those of a pipeline, of a gate and of the setup checks. All of them keep the limits of the copy. */
import './helpers/own-port.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { runPreMergeGateLocal } from '../lib/build.js';
import { selectBuildWork, withBuildIdentity } from '../lib/build-identity.js';
import { guardFlowCommands, requireProtection } from '../lib/build-work/commands.js';
import { listWork } from '../lib/build-work/record.js';
import { openBuildWork } from '../lib/build-work/runtime.js';
import { runPreflight } from '../lib/preflight.js';
import { resolveStratumMcpConnection } from '../lib/stratum-engine.js';
import { StratumMcpClient } from '../lib/stratum-mcp-client.js';
import { runCommand } from '../lib/verify-flows.js';
import { verifyCompletionEvidence, verifyCompletionEvidenceAsync } from '../server/lifecycle-guard.js';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';

const canProtect = process.platform === 'darwin' || (process.platform === 'linux' && existsSync('/usr/bin/bwrap'));
const limits = { skip: canProtect ? false : 'needs sandbox-exec or bubblewrap' };

const flow = command => YAML.stringify({
  version: 1,
  contracts: { V: { status: 'string', children: 'string[]', reason: 'string' } },
  flows: { entry: 'f', f: { input: { word: 'string?' }, output: { from: '${look.output}', contract: 'V' },
    steps: [{ id: 'look', evaluate: { command, in: '${input.word}', timeout_ms: 20000 }, out: 'V' }] } },
});
const verdict = 'printf \'{"status":"closed","children":[],"reason":"%s"}\'';

const inside = (work, action) => withBuildIdentity(async () => { selectBuildWork(work); return action(); });

/** A real engine, started the way a build starts it. */
async function runFlow(spec, cwd) {
  const stratum = new StratumMcpClient();
  await stratum.connect(resolveStratumMcpConnection(cwd));
  try {
    const planned = await stratum.plan(spec, 'f', { word: 'said' }, { workspaceRoot: cwd });
    return JSON.stringify([planned, await stratum.audit(planned.flow_id ?? planned.runId ?? planned.run_id)]);
  } finally { await stratum.close(); }
}

/** The answer of a machine without a sandbox. */
async function withoutSandbox(t, action) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  const restore = () => Object.defineProperty(process, 'platform', real);
  t.after(restore);
  Object.defineProperty(process, 'platform', { ...real, value: 'freebsd' });
  try { return await action(); } finally { restore(); }
}

test('a command of the pipeline works in the copy and cannot write in the project', limits, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const other = join(root, 'other');
  const spec = guardFlowCommands(flow(
    'cat > heard; echo "it\'s here" > local; echo wrong > "' + other + '" || echo held > refused; ' + verdict + ' "$(cat local)"'));
  const seen = await inside(work, () => runFlow(spec, work.root));
  assert.match(seen, /it's here/, seen);
  assert.equal(read(work.root, 'heard'), '"said"');
  assert.equal(read(work.root, 'refused'), 'held\n');
  assert.equal(read(root, 'other'), 'also tracked\n');
});

test('without the build around it the command does not start and says who can run it', async t => {
  const root = project(t);
  const seen = await runFlow(guardFlowCommands(flow('echo ran > started; ' + verdict + ' ok')), root);
  assert.match(seen, /Continue the build with Compose/, seen);
  assert.equal(existsSync(join(root, 'started')), false);
});

test('the guarded text is the same in every copy, and other pipelines keep their text', async t => {
  const root = project(t);
  const spec = flow('true');
  const texts = [];
  for (const work of [fixtureWork(t, root), fixtureWork(t, root, 'OTHER')]) await inside(work, () => texts.push(guardFlowCommands(spec)));
  assert.equal(texts[0], texts[1]);
  assert.notEqual(texts[0], spec);
  assert.equal(texts[0].includes(root), false);
  const plain = '# a remark\nversion: 1\nflows: { entry: f, f: { steps: [{ id: a, do: "evaluate the plan" }] } }\n';
  assert.equal(guardFlowCommands(plain), plain);
});

test('a fanout whose worktrees and checks are run by the engine is refused, the ones that Compose runs are not', () => {
  const fan = fanout => YAML.stringify({ version: 1, flows: { entry: 'f', f: { steps: [{ id: 'spread', fanout }] } } });
  const steps = [{ do: 'work' }];
  for (const fanout of [{ isolation: 'worktree', dispatch: 'engine', steps }, { isolation: 'worktree', steps }, { isolation: 'none', pre_merge: ['npm test'], steps }]) {
    assert.throws(() => guardFlowCommands(fan(fanout)), { code: 'BUILD_FANOUT_UNPROTECTED', message: /“spread”.*was not started.*dispatch: consumer/ });
  }
  for (const fanout of [{ isolation: 'worktree', dispatch: 'consumer', pre_merge: ['npm test'], steps }, { isolation: 'none', steps }]) {
    assert.equal(guardFlowCommands(fan(fanout)), fan(fanout));
  }
});

test('a machine without limits refuses before a copy is made, with the reason and the way on', async t => {
  assert.throws(() => requireProtection('freebsd'), { code: 'BUILD_COMMAND_UNAVAILABLE', message: /was not started.*sandbox-exec.*bubblewrap/ });
  const root = project(t);
  await withoutSandbox(t, () => assert.rejects(inside(undefined, () =>
    openBuildWork({ project: root, target: root, code: 'CASE-1', mode: 'feature', buildId: 'b1' })), { code: 'BUILD_COMMAND_UNAVAILABLE' }));
  assert.deepEqual(listWork(root), []);
});

test('a check before the merge that cannot be protected is no failed check for an agent to repair', async t => {
  const work = fixtureWork(t, project(t));
  await withoutSandbox(t, () => inside(work, () =>
    assert.throws(() => runPreMergeGateLocal(work.root, ['touch started'], undefined, 5000), error => {
      assert.equal(error.code, 'BUILD_COMMAND_UNAVAILABLE');
      assert.match(error.message, /“touch started”.*was not started.*then retry/);
      return true;
    })));
  assert.equal(existsSync(join(work.root, 'started')), false);
});

test('a setup check of the project looks at the copy, leaves the project alone and names a missing program', limits, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const script = 'echo here > checked; echo wrong > "' + join(root, 'other') + '"; pwd';
  put(root, '.compose/compose.json', JSON.stringify({ verify: { preflight: { checks: [
    { id: 'place', command: ['/bin/sh', '-c', script], expect: work.root }, { id: 'gone', command: ['no-such-program-here'] }] } } }));
  const { results } = await inside(work, () => runPreflight({ cwd: root, checksCwd: work.root, mode: 'build', env: {} }));
  const place = results.find(result => result.id === 'place');
  assert.equal(place?.ok, true, JSON.stringify(results));
  assert.equal(read(work.root, 'checked'), 'here\n');
  assert.equal(existsSync(join(root, 'checked')), false);
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(results.find(result => result.id === 'gone').detail, 'command not found: no-such-program-here');
});

test('a sandbox that could not start is told apart from failing tests', limits, async t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const args = line => ({ commitSha: git(root, 'rev-parse', 'HEAD'), cwd: work.root, testsPassClaim: true,
    testCommand: ['/bin/sh', '-c', 'echo "' + line + '" >&2; exit 71'] });
  for (const verify of [verifyCompletionEvidence, verifyCompletionEvidenceAsync]) await inside(work, async () => {
    const held = await verify(args('sandbox-exec: sandbox_apply: Operation not permitted'));
    assert.equal(held.ok, false);
    assert.match(held.reasons.join(), /was not started, the original project could not be protected: sandbox-exec/);
    assert.match((await verify(args('1 test failed'))).reasons.join(), /exited 71/);
  });
  const logPath = join(work.root, 'flow.log');
  const run = await inside(work, () => runCommand({ id: 'f', timeout_s: 10, command: args('bwrap: No permissions').testCommand }, { cwd: work.root, logPath }));
  assert.match(run.spawnError, /could not be protected. bwrap: No permissions/);
});
