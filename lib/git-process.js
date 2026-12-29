/**
 * The one place where Compose starts Git. In the private copy of a build, or in a parallel task of it, Git runs inside the limits of
 * the build: its hooks and filters are programs, and they run code that the build may have changed. In the project, ordinary bookkeeping must not start hooks.
 * The four functions take what their namesakes of node:child_process take, without the program.
 */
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

// Reading the configured folder must see the real answer for the copy and
// merge checks. This exact query neither updates an index nor runs hooks.
const hookQuery = ['rev-parse', '--path-format=absolute', '--git-path', 'hooks'];
function projectArgs(args, action) {
  if (args.length === hookQuery.length && hookQuery.every((word, i) => args[i] === word)) return args;
  // Only the delivery fast-forward (after quietHooks) and the user's roadmap
  // checkpoint intentionally run project checks. Do not infer intent from a verb.
  if (action === 'delivery' && args[0] === 'merge' && args[1] === '--ff-only') return args;
  if (action === 'roadmap' && args[0] === '--literal-pathspecs' && args[1] === 'commit' && args[2] === '--only') return args;
  return ['-c', 'core.hooksPath=/dev/null', ...args];
}

function call(args, { projectAction, ...options } = {}) {
  const work = buildAt(folderOf(args, options.cwd));
  if (!work) return { file: 'git', args: projectArgs(args, projectAction), options };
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

export function gitText(args, options) {
  const { file, args: all, options: own, limits } = call(args, options);
  try { return execFileSync(file, all, own); } catch (error) { throw limits ? plainly(error, args) : projectError(error, args, all); }
}

export function gitFile(args, options, done) {
  const { file, args: all, options: own, limits } = call(args, options);
  return execFile(file, all, own, (error, stdout, stderr) => done(limits ? plainly(error, args) : projectError(error, args, all), stdout, stderr));
}

export function gitSpawn(args, options) {
  const { file, args: all, options: own } = call(args, options);
  return spawn(file, all, own);
}
