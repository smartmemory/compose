// Read Git in its own repository, with no inherited job worktree, alternate index or lazy fetch.
import { execFileSync } from 'node:child_process';

export function gitIn(dir, args, { input, encoding = 'utf8', globs = false } = {}) {
  return execFileSync('git', ['-C', dir, ...args], {
    encoding,
    ...(input !== undefined && { input }),
    maxBuffer: 64 * 1024 * 1024,
    timeout: 10000,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
      ...(!globs && { GIT_LITERAL_PATHSPECS: '1' }),
    },
  });
}
