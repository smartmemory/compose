/** A16-F3: a sign-in file that Git already tracks is named, with a command that works. */
import './helpers/git-env-scrub.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BIN = resolve(import.meta.dirname, '..', 'bin', 'compose.js');
const temps = [];
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });

function project({ track }) {
  const root = mkdtempSync(join(tmpdir(), 'signin-'));
  temps.push(root);
  mkdirSync(join(root, '.compose', 'data'), { recursive: true });
  writeFileSync(join(root, '.compose', 'data', 'remote-auth.json'), '{"secret":"not-a-real-one","devices":[]}');
  git(root, 'init', '-q');
  if (track) { git(root, 'add', '-A'); git(root, 'commit', '-qm', 'one'); }
  return root;
}

function init(root) {
  const home = mkdtempSync(join(tmpdir(), 'signin-home-'));
  temps.push(home);
  const r = spawnSync(process.execPath, [BIN, 'init', '--no-stratum'], { cwd: root, env: { ...process.env, HOME: home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout + r.stderr;
}

test('init warns, changes nothing in Git, and its command takes the file out of Git', () => {
  const root = project({ track: true });
  const head = git(root, 'rev-parse', 'HEAD');
  const out = init(root);
  assert.match(out, /Git tracks private sign-in files/);
  assert.match(out, /pair again/);
  assert.doesNotMatch(out, /not-a-real-one/);
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '');

  const command = out.split('\n').find((l) => l.trim().startsWith('git -C')).trim();
  execFileSync('sh', ['-c', command], { cwd: root });
  assert.ok(existsSync(join(root, '.compose', 'data', 'remote-auth.json')), 'the file stays on disk');
  git(root, 'add', '-A');
  assert.doesNotMatch(git(root, 'ls-files'), /remote-auth\.json/, 'a later git add does not bring it back');
  assert.doesNotMatch(init(root), /Git tracks private sign-in files/);
});

test('no warning when the file is not tracked, or there is no repository', () => {
  const root = project({ track: false });
  assert.doesNotMatch(init(root), /Git tracks private/);
  rmSync(join(root, '.git'), { recursive: true });
  assert.doesNotMatch(init(root), /Git tracks private/);
});
