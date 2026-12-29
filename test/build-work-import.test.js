/** Resume an interrupted local Git transfer. All objects are the original contents of a normal commit. */
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fixtureWork, git, project, put, read } from './helpers/build-work.js';
import { receiveCommit } from '../lib/build-work/combine.js';
import { sealWork } from '../lib/build-work/seal.js';

for (const part of ['commit', 'trees']) {
  test('resume a transfer containing only the saved ' + part, t => {
    const work = fixtureWork(t, project(t));
    put(work.root, 'app/first', 'new revision\n');
    const { commit } = sealWork(work);
    const ids = [commit];
    if (part === 'trees') ids.push(git(work.root, 'rev-parse', commit + '^{tree}'), git(work.root, 'rev-parse', commit + ':app'));
    const pack = execFileSync('git', ['pack-objects', '--stdout'], { cwd: work.root, input: ids.join('\n') + '\n' });
    execFileSync('git', ['unpack-objects', '-q'], { cwd: work.target, input: pack });
    const missing = () => git(work.target, 'rev-list', '--objects', '--no-object-names', '--missing=print', commit, '^' + work.base);
    assert.match(missing(), /^\?/m);
    receiveCommit(work, commit);
    assert.doesNotMatch(missing(), /^\?/m);
    assert.equal(git(work.target, 'show', commit + ':app/first'), 'new revision');
    assert.equal(git(work.target, 'rev-parse', 'HEAD'), work.base);
    assert.equal(git(work.target, 'for-each-ref', '--format=%(refname)', 'refs/compose'), '');
    assert.equal(read(work.target, 'app/first'), 'base\n');
  });
}
