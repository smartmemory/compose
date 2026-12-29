// Opt-in for a Git-owned, single-writer enrollment. The journal and the edited
// record are one commit. Never use a caller's Git directory or staging file.
import { gitText } from './git-process.js';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { bytes } from './roadmap-journal.js';

const changes = '.compose/roadmap-changes';
const rules = changes + '/.gitignore';
const manifest = '.compose/roadmap-portfolio.json';
export const gitRules = '# Compose roadmap Git v1\n*\n!.gitignore\n!' + '[0-9]'.repeat(10) + '.json\n';
/** Is this roadmap kept in Git? A completion is stored only then. Set-up steps: `gitSetup`. */
export const keptInGit = (root) => bytes(join(root, rules)) === gitRules;
export const NOT_IN_GIT =
  'Completed work cannot be recorded yet: this roadmap does not keep its changes in Git. ' +
  'Run “compose roadmap durability status” in the project folder. It lists the steps to turn that on.';
export const gitSetup = {
  steps: [
    'Make the project folder a private Git repository with a branch checked out.',
    'Write the file below with exactly these contents and a final newline.',
    'Commit that file together with .compose/roadmap-portfolio.json, .compose/roadmaps and the numbered files in .compose/roadmap-changes.',
    'Run compose roadmap durability status again. managed must be true.',
  ],
  file: rules,
  contents: gitRules,
};
const receipt = (n) => changes + '/' + String(n).padStart(10, '0') + '.json';
const fail = () => {
  throw Error('Roadmap Git baseline changed. Check the branch, active records and receipt chain.');
};

function git(root, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  return gitText(['--literal-pathspecs', ...args], {
    cwd: root,
    // The approved roadmap commit still runs the project's own commit checks.
    projectAction: args[0] === 'commit' ? 'roadmap' : undefined,
    env,
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function requireBaseline(root, base, paths, allowed = []) {
  for (const args of [
    ['diff', '--cached', base],
    ['diff', base],
    ['ls-files', '--others', '--exclude-standard'],
  ]) {
    const names = args[0] === 'diff' ? [...args, '--name-only', '--no-renames'] : args;
    const found = git(root, ...names, '-z', '--', ...paths)
      .split('\0')
      .filter(Boolean);
    if (found.some((file) => !allowed.includes(file))) fail();
    if (args.includes('--cached') && found.length) fail();
  }
}

// A missing tracked marker must not silently switch a managed installation to local writes.
export function roadmapGit(root, log, retry) {
  const marker = bytes(join(root, rules));
  if (marker !== gitRules) {
    if (marker !== null && marker !== '*\n' && marker.includes('Compose roadmap Git')) fail();
    if (
      existsSync(join(root, '.git')) &&
      git(root, 'rev-list', '--all', '--max-count=1').trim() &&
      git(root, 'ls-tree', 'HEAD', '--', rules) &&
      git(root, 'show', 'HEAD:' + rules) === gitRules
    )
      fail();
    return null;
  }
  if (!existsSync(join(root, '.git')) || realpathSync(git(root, 'rev-parse', '--show-toplevel').trim()) !== root)
    fail();
  if (!git(root, 'branch', '--show-current').trim()) fail();
  const base = git(root, 'rev-parse', 'HEAD').trim();
  if (git(root, 'show', base + ':' + rules) !== gitRules) fail();
  const { enrollment } = JSON.parse(git(root, 'show', base + ':' + manifest));
  if (!/^[a-f0-9]{64}$/.test(enrollment?.digest)) fail();
  const records = '.compose/roadmaps/' + enrollment.digest + '/records';
  const paths = [manifest, changes, records];
  if (!git(root, 'ls-tree', base, '--', records)) fail();
  const committed = git(root, 'ls-tree', '-r', '--name-only', base, '--', changes)
    .trim()
    .split('\n')
    .filter((p) => p !== rules);
  if (
    committed.some((p, i) => p !== receipt(i + 1)) ||
    committed.length > log.events.length ||
    log.events.length > committed.length + 1
  )
    fail();
  const store = { root, base, records, paths, enrollment, sequence: committed.length };
  if (committed.length === log.events.length) requireBaseline(root, base, paths);
  else {
    if (!retry || retry !== log.events.at(-1).request)
      throw Error('Uncommitted roadmap change. Run compose roadmap durability recover.');
    return checkpoint(store, log.events.at(-1));
  }
  return store;
}

// A retry may complete only the next exact approved pair, never arbitrary dirty files.
export function checkpoint(store, event) {
  const { root, base, records, paths, enrollment, sequence } = store;
  const changes = event.changes ?? [event];
  if (
    event.workspace !== enrollment.workspace ||
    event.project !== enrollment.project ||
    event.sequence !== sequence + 1 ||
    !changes.length
  )
    fail();
  const file = receipt(event.sequence);
  const pair = [...changes.map((c) => c.path), file];
  const text = JSON.stringify(event);
  if (bytes(join(root, file)) !== text || git(root, 'ls-tree', base, '--', file)) fail();
  for (const { code, path, before, after } of changes) {
    if (
      !/^[A-Z][A-Z0-9-]{0,158}[A-Z0-9]$/.test(code) ||
      path !== records + '/' + code + '/feature.json' ||
      after === before ||
      bytes(join(root, path)) !== after
    )
      fail();
    const prior = git(root, 'ls-tree', base, '--', path) ? git(root, 'show', base + ':' + path) : null;
    if (prior !== before) fail();
  }
  requireBaseline(root, base, paths, pair);
  try {
    const additions = [...changes.filter((c) => c.before === null).map((c) => c.path), file];
    const code = event.changes ? event.operation + ' ' + changes.length + ' items' : event.code;
    git(root, 'add', '--intent-to-add', '--', ...additions);
    if (git(root, 'rev-parse', 'HEAD').trim() !== base) fail();
    git(root, 'commit', '--only', '-qm', 'roadmap: ' + code + ' (change ' + event.sequence + ')', '--', ...pair);
    const head = git(root, 'rev-parse', 'HEAD').trim();
    const changed = git(root, 'diff', '--name-only', '--no-renames', '-z', base, head).split('\0').filter(Boolean);
    if (
      changed.length !== pair.length ||
      changed.some((p) => !pair.includes(p)) ||
      git(root, 'rev-parse', head + '^').trim() !== base ||
      git(root, 'show', head + ':' + file) !== text ||
      changes.some(({ path, after }) =>
        after === null ? git(root, 'ls-tree', head, '--', path) !== '' : git(root, 'show', head + ':' + path) !== after,
      )
    )
      fail();
    return { ...store, base: head, sequence: event.sequence };
  } catch (error) {
    throw Object.assign(
      Error(
        'Roadmap saved locally. Git checkpoint needs attention. ' + whyNoCommit(root) +
          ' Retry the same request or run compose roadmap durability recover.',
        { cause: error },
      ),
      { detail: String(error.stderr || error.message).trim() },
    );
  }
}

/** Why Git makes no commit here, and what to do. Git's own words are in `detail`: they may name files. */
function whyNoCommit(root) {
  const works = (...args) => { try { return Boolean(git(root, ...args).trim()); } catch { return false; } };
  if (!works('var', 'GIT_AUTHOR_IDENT') || !works('var', 'GIT_COMMITTER_IDENT'))
    return (
      'Git does not know your name and mail address on this computer, and a commit needs both. In a terminal: ' +
      'git config --global user.name "Your name", then git config --global user.email "you@example.com".'
    );
  if (existsSync(join(root, '.git/index.lock')))
    return 'Another Git program is at work in this project, or one was stopped in the middle. Close it first.';
  return 'Git did not make the commit. A check that runs before each commit may have stopped it. The recover command shows what Git said.';
}
