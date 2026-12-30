// Historical landings only. Evidence comes from repositories pinned by the host.
// A caller cannot choose a checkout, a remote, a ref, a status or an approver.
import { gitText } from './git-process.js';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { hash } from './roadmap-journal.js';

function git(path, ...args) {
  try {
    return gitText(['--no-replace-objects', ...args], {
      cwd: path, encoding: 'utf8', timeout: 3000, maxBuffer: 256 * 1024,
      env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    throw Error('Cannot verify landing. Check the repository, commit and fetched origin/main.');
  }
}

function checkout(binding) {
  if (!binding?.path || !binding.origin || resolve(binding.path) !== binding.path ||
      realpathSync(binding.path) !== binding.path ||
      git(binding.path, 'rev-parse', '--show-toplevel') !== binding.path ||
      git(binding.path, 'config', '--local', '--get-all', 'remote.origin.url') !== binding.origin)
    throw Error('Completion repository binding changed');
  return git(binding.path, 'rev-parse', '--verify', 'refs/remotes/origin/main^{commit}');
}

export function landingEvidence(access, command, record) {
  const allowed = access.completion?.repositories;
  const { evidence } = command.values ?? {};
  if (!allowed || !command.reason.trim() || !Array.isArray(evidence) || !evidence.length ||
      evidence.length > 32 || Object.keys(command.values).length !== 1)
    throw Error('Completion requires a reason and 1 to 32 landed commits from configured repositories');
  const seen = new Set(), tips = new Map(), linked = new Set();
  const codes = new Set([record.code, ...(record.aliases ?? [])]);
  const commits = evidence.map(item => {
    const { repository, commit } = item ?? {};
    if (typeof repository !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(repository) ||
        !Object.hasOwn(allowed, repository) || Object.keys(item).length !== 2 ||
        typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit) ||
        seen.has(repository + ':' + commit)) throw Error('Expected unique repository IDs and full lowercase commit SHAs');
    seen.add(repository + ':' + commit);
    const binding = allowed[repository];
    if (!tips.has(repository)) tips.set(repository, checkout(binding));
    const tip = tips.get(repository);
    const path = binding.path;
    let kind;
    try { kind = git(path, 'cat-file', '-t', commit); } catch {
      throw Error('Cannot verify landing: this computer does not have commit ' + commit.slice(0, 12) + ' in ' + repository + '. Run git fetch and try again.');
    }
    if (kind !== 'commit') throw Error('Evidence is not a commit');
    try { git(path, 'merge-base', '--is-ancestor', commit, tip); } catch {
      throw Error('Cannot verify landing: as last fetched, main in ' + repository + ' does not hold commit ' + commit.slice(0, 12) + '. Run git fetch and try again. If it is still missing, it was not merged.');
    }
    const [tree, parents, committedAt, message] =
      git(path, 'show', '-s', '--format=%T%x00%P%x00%cI%x00%B', commit).split('\0');
    const firstParent = parents.split(' ')[0];
    if (firstParent ? tree === git(path, 'rev-parse', firstParent + '^{tree}') : !git(path, 'ls-tree', tree))
      throw Error('A landing commit must change files');

    const mentions = message.match(/[A-Za-z0-9_.-]+/g) ?? [];
    if (mentions.some(word => codes.has(word.replace(/\.$/, '')))) linked.add(repository);
    return { repository, commit, tip, committedAt };
  });
  for (const id of tips.keys()) if (!linked.has(id))
    throw Error('At least one commit in ' + id + ' must name this ' + (record.level === 'task' ? 'task' : 'feature') + ' or its recorded alias');
  for (const id of record.repositories ?? []) if (!tips.has(id))
    throw Error('Missing completion evidence for ' + id);
  return { kind:'landed-commits', commits };
}

export function withLandingEvidence(record, command, source, actor) {
  const completions = source.commits.map(({ repository, commit, tip, committedAt }) => ({
    completion_id: hash([command.workspace, command.project, record.code, repository, commit]),
    feature_code: record.code, commit_sha: commit, repository, verified_main: tip, committed_at: committedAt,
    recorded_by: actor, notes: command.reason, request: command.request,
  }));
  return {...record, completions:[...(record.completions ?? []), ...completions]};
}
