/** Host commands use OS write limits. Agents receive their own native policies and never a second wrapper. */
import { execSync, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { scopedBuildWork } from '../build-identity.js';
import { quietGit, withoutCredentials } from '../command-environment.js';
import { groupSync } from './command-group.js';
import { gitEnvironment } from './git.js';
import { contains, limited, protectedRoots, protectionProblem, unavailable } from './limits.js';

export { protectionProblem };

/** For a program of a build. It gets no credential except the login that `keep` names. Unchanged outside a build. */
export function buildEnvironment(given = process.env, keep = []) {
  const work = scopedBuildWork();
  if (!work) return given;
  const env = withoutCredentials(given, keep);
  return { ...env, ...quietGit(env), COMPOSE_TARGET: work.project, STRATUM_PROTECTED_ROOTS: JSON.stringify(protectedRoots(work)),
    COMPOSE_GUARD_NODE: process.execPath, COMPOSE_GUARD_SCRIPT: guardedShell(), COMPOSE_GUARD_LIMITS: JSON.stringify(limited(work, [], 'the commands of the pipeline').flat()) };
}

const guardedShell = () => fileURLToPath(new URL('./guarded-shell.js', import.meta.url)); // not on loading: see command-group.js

const shell = command => ['/bin/sh', '-c', command];

export const protectedCommand = (work, command, platform, switchFile) => limited(work, shell(command), command, platform, switchFile);

/** Asked before a copy is made or an agent is paid: a build ends with commands, and none of them may start without limits. */
export function requireProtection(platform = process.platform) {
  const [binary, args] = platform === 'darwin' ? ['/usr/bin/sandbox-exec', ['-p', '(version 1) (allow default)', '/usr/bin/true']]
    : platform === 'linux' ? ['/usr/bin/bwrap', ['--bind', '/', '/', '--dev-bind', '/dev', '/dev', '--proc', '/proc', '--', '/bin/sh', '-c', ':']] : [];
  const { status, stderr, error } = binary ? spawnSync(binary, args, { encoding: 'utf8', timeout: 10000 }) : {};
  if (status === 0) return;
  throw Object.assign(new Error('Compose cannot protect the original project from the commands of a build on this machine, so the build was not started. ' +
    'Use a Mac with sandbox-exec or a Linux runner with bubblewrap, then start it there. Planning works here.' +
    (stderr?.trim() || error ? ' ' + (stderr?.trim() || error.message).slice(0, 400) : '')), { code: 'BUILD_COMMAND_UNAVAILABLE' });
}

const quoted = text => "'" + text.replaceAll("'", "'\\''") + "'";
const GUARD = 'test -n "$COMPOSE_GUARD_SCRIPT" || { echo "Compose has to run this command, to keep the original project unchanged. Continue the build with Compose." >&2; exit 1; }; ' +
  'exec "$COMPOSE_GUARD_NODE" "$COMPOSE_GUARD_SCRIPT" ';

/**
 * A fanout that the engine runs in worktrees of its own: its Git commands and the checks before its merge have no limits, and
 * Compose cannot put any around them. The bundled pipelines let Compose run theirs.
 */
function refuseEngineWorktrees(steps) {
  const step = steps.find(({ fanout }) => fanout && fanout.dispatch !== 'consumer' && (fanout.isolation === 'worktree' || fanout.pre_merge?.length));
  if (!step) return;
  throw Object.assign(new Error('The step “' + step.id + '” of this pipeline lets the engine work in worktrees of its own, where Compose cannot keep the original project ' +
    'unchanged, so the build was not started. Write “dispatch: consumer” in its fanout, as the bundled pipelines do, then start again.'), { code: 'BUILD_FANOUT_UNPROTECTED' });
}

/**
 * The engine starts the commands of a pipeline itself. They get the limits of the copy too. The text names no folder:
 * a retry compares it with the one of the earlier run, and a different text would run finished steps again.
 */
export function guardFlowCommands(specYaml) {
  if (!/\b(?:evaluate|fanout)\b/.test(specYaml)) return specYaml;
  const spec = YAML.parse(specYaml);
  const steps = Object.values(spec?.flows ?? {}).flatMap(flow => flow?.steps ?? []);
  refuseEngineWorktrees(steps);
  const commands = [...steps, ...steps.flatMap(step => step.fanout?.steps ?? [])].map(step => step.evaluate).filter(step => typeof step?.command === 'string');
  if (!commands.length) return specYaml;
  for (const step of commands) step.command = GUARD + quoted(step.command);
  return YAML.stringify(spec);
}

/** The limits of the copy around a program and its arguments. Unchanged outside a build. A folder of the project becomes read-only. */
export function protectedArgv(argv) {
  const work = scopedBuildWork();
  if (!work) return argv;
  // The shell keeps the usual answer for a missing program, 127. The sandbox has its own.
  const [binary, args] = limited(work, ['/bin/sh', '-c', 'exec "$0" "$@"', ...argv], argv.join(' '));
  return [binary, ...args];
}

/** Runs a command that Compose waits for. At its time limit everything it started ends with it, and in a build also when it ends by itself. */
export function runCheckedCommand(command, options) {
  const work = scopedBuildWork();
  if (!work) return process.platform === 'win32' ? execSync(command, options) : outputOf(command, groupSync(shell(command), options), options);
  const cwd = realpathSync(options.cwd);
  if (protectedRoots(work).some(path => contains(path, cwd))) throw new Error('The check points at the original project. Use the private build folder.');
  const result = groupSync(protectedCommand(work, command).flat(), { ...options, cwd, env: buildEnvironment(options.env ?? gitEnvironment(), options.keep) });
  const problem = protectionProblem(result.stderr);
  if (problem) throw unavailable(command, problem);
  return outputOf(command, result, options);
}

/** The output, or an error with the fields execSync gives. */
function outputOf(command, result, { timeout }) {
  if (!result.error && result.status === 0) return result.stdout;
  const why = result.error?.code === 'ETIMEDOUT' ? 'It did not end within ' + timeout / 1000 + ' seconds (ETIMEDOUT).' : result.error?.message ?? String(result.stderr ?? '');
  throw Object.assign(new Error('Command failed: ' + command + (why && '\n' + why)), result, { code: result.error?.code, error: undefined });
}
