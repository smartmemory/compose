/**
 * A build works in a copy of the last commit, so a project that builds needs one. `commitProject` commits everything
 * that is there; what a test writes afterwards is a draft of the person, which the build does not see.
 * The copies lie under the home folder. With `t` they go when the test ends: call it before the project's own removal is
 * registered, because the list of copies is in the project.
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { listWork } from '../../lib/build-work/record.js';
import { assertOutsideRealRepo, isolatedGitEnv } from './git-sandbox.js';

/** Removes the copies the builds of this project left. */
export function removeCopies(dir) {
  for (const work of listWork(dir)) if (work.root) rmSync(dirname(work.root), { recursive: true, force: true });
}

export function commitProject(dir, t) {
  assertOutsideRealRepo(dir);
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe', env: isolatedGitEnv() });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'the project');
  t?.after(() => removeCopies(dir));
  return dir;
}
