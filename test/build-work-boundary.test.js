/** Private build context covers foreground commands and disappears at the end of each async build. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { withBuildIdentity, selectBuildWork, scopedBuildWork } from '../lib/build-identity.js';
import { buildEnvironment, runCheckedCommand, protectedCommand } from '../lib/build-work/commands.js';
import { fixtureWork, project, put, read } from './helpers/build-work.js';

test('a command and its child can write to the private folder but not back to the project', t => {
  const root = project(t);
  const work = fixtureWork(t, root);
  const other = fixtureWork(t, root, 'OTHER');
  put(other.root, 'draft', 'theirs');
  const env = { ...process.env, ORIGINAL: join(root, 'other'), NEIGHBOUR: join(other.root, 'draft') };
  const options = { cwd: work.root, timeout: 60_000, encoding: 'utf8', stdio: 'pipe', env };
  withBuildIdentity(() => {
    selectBuildWork(work);
    if (process.platform !== 'darwin' && !(process.platform === 'linux' && existsSync('/usr/bin/bwrap'))) {
      assert.throws(() => runCheckedCommand('touch absent', options), /cannot protect/i);
      assert.equal(existsSync(join(work.root, 'absent')), false);
      return;
    }
    assert.equal(runCheckedCommand('echo ok > local && printf "%s" "$COMPOSE_TARGET"', options), root);
    assert.throws(() => runCheckedCommand('echo wrong > "$ORIGINAL"', options));
    assert.throws(() => runCheckedCommand('sh -c \'echo wrong > "$NEIGHBOUR"\'', options));
    assert.equal(read(work.root, 'local'), 'ok\n');
  });
  assert.equal(read(root, 'other'), 'also tracked\n');
  assert.equal(read(other.root, 'draft'), 'theirs');
  assert.throws(() => protectedCommand(work, 'touch original', 'unsupported'), /cannot protect/i);
});

test('two builds in one process keep their own control projects and provider restrictions', async t => {
  const works = [project(t), project(t)].map(root => fixtureWork(t, root));
  const prior = process.env.COMPOSE_TARGET;
  await Promise.all(works.map(work => withBuildIdentity(async () => {
    selectBuildWork(work);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(scopedBuildWork().id, work.id);
    const env = buildEnvironment({ COMPOSE_TARGET: '/wrong' });
    assert.equal(env.COMPOSE_TARGET, work.project);
    assert.ok(JSON.parse(env.STRATUM_PROTECTED_ROOTS).includes(work.target));
    assert.ok(JSON.parse(env.STRATUM_PROTECTED_ROOTS).includes(work.common));
  })));
  assert.equal(scopedBuildWork(), undefined);
  assert.equal(process.env.COMPOSE_TARGET, prior);
});
