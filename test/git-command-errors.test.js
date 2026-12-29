// Git's failure belongs to the caller's command, with the original diagnostics intact.
import './helpers/git-env-scrub.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { gitFile, gitText } from '../lib/git-process.js';
import { project } from './helpers/build-work.js';

const args = ['-c', 'color.ui=false', 'rev-parse', '--verify', 'test-missing-commit^{commit}'];
const command = 'git ' + args.join(' ');

function check(error) {
  assert.ok(error instanceof Error);
  assert.equal(error.message.split('\n')[0], 'Command failed: ' + command);
  assert.equal(error.signal, null);
  assert.match(error.stderr, /fatal:/i);
  assert.ok(error.message.includes(error.stderr.trim()));
}

test('gitText reports the requested command and keeps the original nonzero exit', t => {
  const cwd = project(t);
  assert.throws(() => gitText(args, { cwd, encoding: 'utf8', stdio: 'pipe' }), error => {
    check(error);
    assert.equal(error.status, 128);
    return true;
  });
});

test('gitFile names the requested command in both the message and cmd', async t => {
  const cwd = project(t);
  const { error, out, err } = await new Promise(resolve => {
    gitFile(args, { cwd, encoding: 'utf8' }, (error, out, err) => resolve({ error, out, err }));
  });
  assert.equal(error.cmd, command);
  assert.equal(error.code, 128);
  assert.equal(error.signal, null);
  assert.equal(out, '');
  assert.match(err, /fatal:/i);
  assert.ok(error instanceof Error);
  assert.equal(error.message.split('\n')[0], 'Command failed: ' + command);
  assert.ok(error.message.includes(err.trim()));
});

test('a successful asynchronous call has no error or diagnostic', async t => {
  const cwd = project(t);
  const { error, out, err } = await new Promise(resolve => {
    gitFile(['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }, (error, out, err) => resolve({ error, out, err }));
  });
  assert.equal(error, null);
  assert.match(out.trim(), /^[0-9a-f]{40,64}$/);
  assert.equal(err, '');
});
