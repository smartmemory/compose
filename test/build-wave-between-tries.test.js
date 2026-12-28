/**
 * test/build-wave-between-tries.test.js: a build that works in waves breaks off after its merge and is resumed. The waves are in
 * its own copy, so what the person changed in between is neither read nor committed (COMP-V2-ACCEPTANCE-FIXES-1, C5-A09-5).
 */
import './helpers/own-port.js';
import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWaveFixture, waveSpec } from './helpers/build-wave-fixture.js';
import { git } from './helpers/consumer-wave-fixture.js';
import { draftsOf, read } from './helpers/private-build.js';
process.env.NODE_ENV = 'test';

const agentRuns = (f) => f.stratum.calls.filter((call) => call.type === 'agentRun').length;

/** A wave build with a ship step whose connection is lost after the merge of the wave; a resume goes on with the ship step. */
function brokenAfterTheWave(t) {
  const f = buildWaveFixture(t, { spec: waveSpec({ ship: true }), files: {
    'package.json': JSON.stringify({ scripts: { test: 'node -e "console.log(\'# tests 1\\n# pass 1\\n# fail 0\')"' } }),
    'read.md': 'first\n',
  } });
  const ready = (id) => ({ status: 'ready', runId: f.runId, revisionDigest: 'revision',
    ready: [{ id, agent: 'claude', do: id, dispatchToken: `${id}-token`, attempt: 1 }] });
  const { gateResolve, stepDone } = f.stratum;
  f.stratum.gateResolve = async (...args) => {
    await gateResolve(...args); f.state.status = 'running'; f.persist();
    return ready('review');
  };
  f.stratum.stepDone = async (...args) => {
    if (args[1] === 'review') throw new Error('the connection was lost');
    if (args[1] !== 'ship') return stepDone(...args);
    f.state.status = 'completed'; f.persist();
    return { status: 'completed', runId: f.runId };
  };
  f.stratum.resume = async () => ready('ship');
  return f;
}

function personDrafts(f, alsoTheWave) {
  writeFileSync(join(f.cwd, 'mine.txt'), 'mine\n');
  writeFileSync(join(f.cwd, 'read.md'), 'my words\n');
  writeFileSync(join(f.cwd, 'staged.txt'), 'staged\n');
  git(f.cwd, ['add', 'staged.txt']);
  if (alsoTheWave) writeFileSync(join(f.cwd, 'f1.txt'), 'my line\n');
  return draftsOf(f.cwd);
}

for (const [name, alsoTheWave] of [
  ['new, changed and staged files of the person stay out', false],
  ['a file of the wave that the person wrote too stays as it is, and the merge waits', true],
]) {
  test(`a wave build is resumed after it broke off: ${name}`, { timeout: 60_000 }, async (t) => {
    const f = brokenAfterTheWave(t);
    await assert.rejects(f.run(), /the connection was lost/);
    assert.equal(git(f.cwd, ['rev-parse', 'HEAD']), f.base, 'nothing is merged yet');
    assert.equal(existsSync(join(f.cwd, 'f1.txt')), false, 'the wave is in the copy only');
    const first = f.copy();
    assert.equal(read(first.cwd, 'f1.txt'), 'wave 0\n');
    const [before, runs] = [personDrafts(f, alsoTheWave), agentRuns(f)];

    await f.run({ resume: true }).catch((error) => { if (!alsoTheWave) throw error; });
    assert.deepEqual(draftsOf(f.cwd), before, 'every draft is as it was, staged or not');
    const receipt = f.copy();
    assert.equal(receipt.id, first.id, 'the same copy goes on');
    assert.equal(agentRuns(f), runs, 'no lane works a second time');
    const committed = [...new Set(git(f.cwd, ['log', '--name-only', '--pretty=format:', `${f.base}..HEAD`]).split('\n').filter((file) => file && !/^docs\//.test(file)))];
    if (!alsoTheWave) {
      assert.equal(receipt.phase, 'removed', receipt.reason);
      assert.deepEqual(committed, ['f1.txt']);
      assert.equal(git(f.cwd, ['show', 'HEAD:f1.txt']), 'wave 0');
      return;
    }
    assert.equal(receipt.phase, 'retained', receipt.reason);
    assert.match(receipt.reason, /f1\.txt/);
    assert.deepEqual(committed, []);
    assert.equal(git(receipt.cwd, ['show', `${receipt.seal.commit}:f1.txt`]), 'wave 0', 'the work of the wave is saved in the copy');
  });
}

test('the first wave of a fresh start begins at the last commit; what lies in the project holds back only the merge', { timeout: 60_000 }, async (t) => {
  const seen = [];
  const f = buildWaveFixture(t, { files: { 'f1.txt': 'first\n' }, mutate: (cwd) => {
    seen.push(readFileSync(join(cwd, 'f1.txt'), 'utf8'));
    writeFileSync(join(cwd, 'f1.txt'), 'wave 0, and more\n');
  } });
  writeFileSync(join(f.cwd, 'f1.txt'), 'left by an earlier try\n');
  await f.run().catch(() => {});
  assert.deepEqual(seen, ['first\n']);
  assert.equal(f.journal().mergeTransactions.at(-1).gateOutcome, 'approve');
  assert.equal(readFileSync(join(f.cwd, 'f1.txt'), 'utf8'), 'left by an earlier try\n');
  assert.equal(git(f.cwd, ['rev-parse', 'HEAD']), f.base);
  const receipt = f.copy();
  assert.equal(receipt.phase, 'retained', receipt.reason);
  assert.match(receipt.reason, /f1\.txt/);
  assert.equal(read(receipt.cwd, 'f1.txt'), 'wave 0, and more\n');
});
