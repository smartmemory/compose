/** Real, disposable Git repositories used by the private build exercises. */
import './git-env-scrub.js';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { reserveWork, activateWork, checkpoint, listWork } from '../../lib/build-work/record.js';

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
export const read = (cwd, path) => readFileSync(join(cwd, path), 'utf8');
export function put(cwd, path, text) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
}

export function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_workspace_')));
  t.after(() => {
    if (existsSync(root)) for (const work of listWork(root)) {
      if (work.root) rmSync(dirname(work.root), { recursive: true, force: true });
    }
    rmSync(root, { recursive: true, force: true });
  });
  git(root, 'init', '-qb', 'main');
  git(root, 'config', 'user.name', 'Build Test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  put(root, '.gitignore', '.compose/data/\ncache/\nnode_modules/\n');
  put(root, 'app/first', 'base\n');
  put(root, 'other', 'also tracked\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  return root;
}

// A real test of a file in the checked-out commit for cases whose subject is a successful automatic merge.
export function addFileTest(cwd, file = 'app/first') {
  put(cwd, 'package.json', JSON.stringify({ scripts: { test: 'node --test --test-reporter=tap saved.test.cjs' } }));
  put(cwd, 'saved.test.cjs', `const fs = require('node:fs');
require('node:test')('the saved file is nonempty', () => {
  require('node:assert').ok(fs.readFileSync(${JSON.stringify(file)}, 'utf8').trim());
});
`);
}

export function testedProject(t) {
  const root = project(t);
  addFileTest(root);
  git(root, 'add', 'package.json', 'saved.test.cjs');
  git(root, 'commit', '-qm', 'project tests');
  return root;
}

const copies = new Map();

/** The private copy of a build of this project, for a test of the ship step alone. `workAt` names its receipt. */
export function copyForShip(t, target, { code, mode } = {}) {
  const work = fixtureWork(t, target, code, mode);
  checkpoint(work, 'running', { featureDir: join(work.cwd, 'docs', mode === 'bug' ? 'bugs' : 'features', work.code), roadmap: join(work.cwd, 'ROADMAP.md') });
  put(work.root, '.git/info/exclude', '.compose/data/\n'); // as the setup of a real copy does
  copies.set(work.cwd, work);
  return work.cwd;
}
export const workAt = (cwd) => copies.get(cwd);

// Build an independent checkout to exercise recovery and delivery without starting an agent.
export function fixtureWork(t, target, code = 'TEST-1', mode = 'feature') {
  const work = reserveWork({ project: target, target, code, mode });
  t.after(() => rmSync(dirname(work.root), { recursive: true, force: true }));
  mkdirSync(work.root);
  git(work.root, 'init', '-qb', work.branch);
  git(work.root, 'config', 'user.name', 'Build Test');
  git(work.root, 'config', 'user.email', 'test@example.invalid');
  git(work.root, 'fetch', '-q', work.target, work.base);
  git(work.root, 'checkout', '-qB', work.branch, work.base);
  activateWork(work);
  return work;
}
