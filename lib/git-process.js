/**
 * The one place where Compose starts Git. In the private copy of a build, or in a parallel task of it, Git runs inside the limits of
 * the build: its hooks and filters are programs, and they run code that the build may have changed. In the project, ordinary bookkeeping must not start hooks.
 * The four functions take what their namesakes of node:child_process take, without the program.
 */
import { isUtf8 } from 'node:buffer';
import { maskSecrets } from './mask-secrets.js';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { scopedBuildWork } from './build-identity.js';
import { commandEnvironment, quietGit } from './command-environment.js';
import { inGroup } from './build-work/command-group.js';
import { contains, limited, protectedRoots, protectionProblem, unavailable } from './build-work/limits.js';
import { restorePolicy } from './build-work/git-settings.js';

// 1. Whose folder is it?

// `git -C a -C b` works where the last one leads.
function folderOf(args, cwd = process.cwd()) {
  let at = resolve(String(cwd instanceof URL ? cwd.pathname : cwd));
  for (let i = 0; i < args.length && args[i].startsWith('-'); i++) {
    if (args[i] === '-C') at = resolve(at, args[++i]);
    else if (args[i] === '-c') i++;
  }
  try { return realpathSync(at); } catch { return null; } // Git says itself that the folder is missing
}

/** The private copy that a folder belongs to: inside of it, or a parallel task linked to it. */
function copyWith(path) {
  let builds;
  try { builds = realpathSync(join(homedir(), '.compose', 'builds')); } catch { return null; }
  const idOf = place => contains(builds, place) && place !== builds ? relative(builds, place).split(sep)[0] : null;
  let id = idOf(path);
  for (let top = path; !id; top = dirname(top)) {
    const mark = lstatSync(join(top, '.git'), { throwIfNoEntry: false });
    if (mark?.isFile()) id = idOf(/^gitdir: (.+)$/m.exec(readFileSync(join(top, '.git'), 'utf8'))?.[1] ?? '/');
    if (mark || top === dirname(top)) break;
  }
  return id && ownerOf(join(builds, id));
}

function ownerOf(parent) {
  const { id, project, target, common } = JSON.parse(readFileSync(join(parent, 'owner.json'), 'utf8'));
  const receipt = join(project, '.compose', 'data', 'build-work', id + '.json');
  const { inputs, linked } = existsSync(receipt) ? JSON.parse(readFileSync(receipt, 'utf8')) : {};
  return { id, project, target, common, inputs, linked, root: join(parent, 'repo') };
}

/** The build whose limits apply to Git in this folder, or null. During a build that is every folder except the person's own. */
function buildAt(path) {
  if (!path) return null;
  const work = scopedBuildWork();
  if (!work?.root) return copyWith(path);
  return protectedRoots(work).some(root => contains(root, path)) ? null : work;
}

// A command of the build that uses Compose stands inside the limits already, and they cannot be laid twice.
function insideLimits(work) {
  try { accessSync(work.project, constants.W_OK); return false; } catch (error) { return ['EPERM', 'EROFS'].includes(error.code); } // not EACCES: that is a folder the person made read-only
}

// 2. What Git and its hooks may know

const harmless = /^GIT_(?:(?:AUTHOR|COMMITTER)_\w+|CONFIG_(?:GLOBAL|SYSTEM|NOSYSTEM)|LITERAL_PATHSPECS|OPTIONAL_LOCKS|NO_LAZY_FETCH|NO_REPLACE_OBJECTS)$/;

/** What a command of an agent gets, and of the GIT_ variables only those that start no program and lead nowhere else, or that the caller set. */
function limitedEnvironment(given = process.env) {
  const env = commandEnvironment(given);
  for (const name of Object.keys(env)) {
    if (name.startsWith('GIT_') && !harmless.test(name) && env[name] === process.env[name]) delete env[name];
  }
  return { ...env, GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no', GIT_EDITOR: ':', GIT_SEQUENCE_EDITOR: ':', GIT_PAGER: 'cat', ...quietGit(env) };
}

// 3. Start it

/** For a fetch out of a copy: the program that reads the copy stands inside the limits too, whoever starts the fetch. */
export function uploadFrom(folder) {
  const work = buildAt(folderOf([], folder));
  if (!work || insideLimits(work)) return [];
  restorePolicy(work);
  const quoted = text => "'" + text.replaceAll("'", "'\\''") + "'";
  return ['--upload-pack=' + limited(work, ['git', 'upload-pack'], 'git upload-pack').flat().map(quoted).join(' ')];
}

// The copy needs the resolved folder. The delivery notice also needs the
// configured link itself. Only these exact, read-only path queries qualify.
const hookQueries = [
  ['rev-parse', '--path-format=absolute', '--git-path', 'hooks'],
  ['rev-parse', '--git-path', 'hooks'],
];

// Only the verified record-and-receipt commit made by roadmap-git may use
// project checks. A verb or action label alone never changes the policy.
function roadmapCommit(args, action) {
  return action === 'roadmap' && args[0] === '--literal-pathspecs' &&
    args[1] === 'commit' && args[2] === '--only' && args[3] === '-qm' &&
    args[4]?.startsWith('roadmap: ') && args[5] === '--' && args.length >= 8 &&
    /^\.compose\/roadmap-changes\/\d{10}\.json$/.test(args.at(-1)) &&
    args.slice(6, -1).every(name => /^\.compose\/roadmaps\/[a-f0-9]{64}\/records\/[A-Z][A-Z0-9-]*\/feature\.json$/.test(name));
}

// Reading immutable objects, refs or the configuration itself does not start
// a hook. Avoid a second process for every commit in a history walk.
const metadata = new Set(['config', 'rev-parse', 'cat-file', 'ls-tree', 'merge-base', 'for-each-ref', 'rev-list', 'show-ref']);

// Optional status readers can tolerate an unreadable Git configuration.
// Failures establishing the build boundary must still reach the caller.
class ProjectSettingsError extends Error {}

// Git prints the location of a malformed include. Keep that detail, never
// the stdout listing of settings, when explaining why a command was stopped.
function settingsError(read, cwd, timeout) {
  const { error, status, signal } = read;
  let detail = read.stderr?.toString().trim() || error?.message || signal || 'exit ' + status;
  if (error?.code === 'ETIMEDOUT') detail = 'The read timed out after ' + timeout + ' ms.';
  if (error?.code === 'ENOENT') detail = cwd && !existsSync(cwd)
    ? 'The working folder is missing (' + cwd + ').' : 'Cannot find Git. Check the Git executable and PATH.';
  const message = 'Could not read the project Git settings. ' + maskSecrets(detail);
  return Object.assign(new ProjectSettingsError(message, { cause: error }), { code: error?.code ?? status, status, signal, stderr: message });
}

function invalidHook(message) {
  return new ProjectSettingsError(message + " Locate it with git config --includes --show-origin --name-only --get-regexp '^hook\\.'. Rename it before continuing.");
}

// Inspect only hook key names. A malformed byte elsewhere is unrelated.
// A lossy UTF-8 decode could disable a different name and leave this one active.
function hookNames(bytes) {
  const names = new Set();
  for (const key of bytes.toString('latin1').split('\0')) {
    const match = /^hook\.(.*)\.(?:command|event)$/is.exec(key);
    if (!match) continue;
    const raw = Buffer.from(match[1], 'latin1');
    if (!raw.length) throw invalidHook('The project has an empty Git hook name.');
    if (!isUtf8(raw)) throw invalidHook('A Git hook name is not valid UTF-8.');
    const name = raw.toString();
    if (name.includes('=')) throw invalidHook('Git hook ' + maskSecrets(JSON.stringify(name)) + ' contains an equals sign.');
    names.add('hook.' + name);
  }
  return names;
}

// Git can register checks in the settings themselves, independently of the
// hook folder. Let Git resolve includes and the worktree. Read only key names.
// Never cache the result: the last merge could have changed an included file.
function namedChecks(args, { cwd, env, timeout }) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree'].includes(args[i]) ? 2 : 1;
  if (metadata.has(args[i])) return [];
  const settings = { ...(env ?? process.env) };
  // Only the config subcommand honors this legacy override.
  delete settings.GIT_CONFIG;
  const limit = timeout || 10000;
  const read = spawnSync('git', [...args.slice(0, i), 'config', '--includes', '--name-only', '--list', '-z'], {
    cwd, env: settings, timeout: limit, maxBuffer: 4 * 1024 * 1024,
  });
  if (read.error || read.status !== 0) throw settingsError(read, cwd, limit);
  return hookNames(read.stdout);
}

function projectCall(args, action, options) {
  const git = { file: 'git', args, options };
  if (hookQueries.some(query => args.length === query.length && query.every((word, i) => args[i] === word))) return git;
  if (roadmapCommit(args, action)) return git;
  // A merge may introduce new settings before Git considers automatic
  // maintenance. Leave that separate operation to the person's own Git.
  const switches = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
  for (const name of namedChecks(args, options)) switches.push('-c', name + '.enabled=false');
  // Git passes its -c switches to child processes. Restore the caller's
  // settings for the requested test so it measures the real revision.
  if (args[0] === 'bisect' && args[1] === 'run') {
    const env = { ...(options.env ?? process.env) };
    const restore = env.GIT_CONFIG_PARAMETERS === undefined
      ? 'unset GIT_CONFIG_PARAMETERS'
      : 'export GIT_CONFIG_PARAMETERS="$COMPOSE_BISECT_PARAMETERS"; unset COMPOSE_BISECT_PARAMETERS';
    if (env.GIT_CONFIG_PARAMETERS !== undefined) env.COMPOSE_BISECT_PARAMETERS = env.GIT_CONFIG_PARAMETERS;
    git.options = { ...options, env };
    args = ['bisect', 'run', 'sh', '-c', restore + '; exec "$@"', 'compose-test', ...args.slice(2)];
  }
  git.args = [...switches, ...args];
  return git;
}

function call(args, { projectAction, ...options } = {}) {
  const work = buildAt(folderOf(args, options.cwd));
  if (!work) return projectCall(args, projectAction, options);
  if (insideLimits(work)) return { file: 'git', args, options };
  restorePolicy(work);
  const [file, all] = limited(work, ['git', ...args], 'git ' + args.join(' ').slice(0, 80));
  return { file, args: all, options: { ...options, env: limitedEnvironment(options.env) }, limits: true };
}

/**
 * These start hooks and filters. At a time limit Git alone would end, and its hook would go on writing in the copy. Outside the limits
 * nothing changes: a hook or a signing program of the person may need the terminal, which a group of its own does not have.
 */
const startsPrograms = new Set(['add', 'am', 'checkout', 'cherry-pick', 'commit', 'merge', 'rebase', 'revert', 'worktree']);

function inOwnGroup(args, started) {
  const command = args.find((arg, i) => !arg.startsWith('-') && !['-c', '-C'].includes(args[i - 1]));
  if (!started.limits || !started.options.timeout || !startsPrograms.has(command)) return started;
  return { ...started, ...inGroup([started.file, ...started.args], started.options) };
}

// The text of a failure names the Git command, not the limits around it.
function plainly(error, args) {
  if (!error) return error;
  const problem = protectionProblem(error.stderr);
  if (problem) return Object.assign(unavailable('git ' + args[0], problem), { cause: error });
  error.message = String(error.message).replace(/^Command failed: .*/, () => 'Command failed: git ' + args.join(' '));
  return error;
}

// Keep the project caller's command in both Node diagnostics. Do not
// reconstruct the Error or replace any part of Git's own stderr.
function projectError(error, args, actual) {
  if (!error || args === actual) return error;
  const cmd = 'git ' + args.join(' ');
  const prefix = 'Command failed: git ' + actual.join(' ');
  if (error.message.startsWith(prefix)) error.message = 'Command failed: ' + cmd + error.message.slice(prefix.length);
  if ('cmd' in error) error.cmd = cmd;
  return error;
}

export function gitSync(args, options) {
  const { file, args: all, options: own, limits } = inOwnGroup(args, call(args, options));
  const result = spawnSync(file, all, own);
  const problem = limits && protectionProblem(result.stderr);
  if (problem) throw unavailable('git ' + args[0], problem);
  return result;
}

/** A failed query or unreadable setting can mean no answer. A failed build protection cannot. */
export function gitOutput(cwd, args) {
  try {
    const answer = gitSync(args, { cwd, encoding: 'utf8' });
    return answer.status === 0 ? (answer.stdout ?? '').trim() : null;
  } catch (error) {
    if (error instanceof ProjectSettingsError) return null;
    throw error;
  }
}

export function gitText(args, options) {
  const { file, args: all, options: own, limits } = call(args, options);
  try { return execFileSync(file, all, own); } catch (error) { throw limits ? plainly(error, args) : projectError(error, args, all); }
}

export function gitFile(args, options, done) {
  let command;
  try { command = call(args, options); } catch (error) {
    error.cmd = 'git ' + args.join(' ');
    const output = value => options?.encoding === 'buffer' || options?.encoding === null ? Buffer.from(value) : value;
    queueMicrotask(() => done(error, output(''), output(error.stderr || error.message)));
    return null; // no child started
  }
  const { file, args: all, options: own, limits } = command;
  return execFile(file, all, own, (error, stdout, stderr) => done(limits ? plainly(error, args) : projectError(error, args, all), stdout, stderr));
}

export function gitSpawn(args, options) {
  const { file, args: all, options: own } = call(args, options);
  return spawn(file, all, own);
}
