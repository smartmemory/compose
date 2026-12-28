/** A command that Compose waits for ends together with everything it started. Agents and engines are not started here. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scopedBuildWork } from '../build-identity.js';

// Asked for at the start of a command, not on loading: a page test loads this module too, and there it has no file address.
const runner = () => fileURLToPath(new URL('./command-group-runner.js', import.meta.url));

/**
 * What to start instead of `argv`, so that it leads a process group which ends at the caller's time limit, and with the caller.
 * This process has to start it itself: the runner watches the one that did.
 * In a build, what the command leaves running when it ends by itself is ended too: nothing may write in the copy after its check.
 */
export function inGroup(argv, options = {}) {
  const [file, ...args] = argv;
  if (process.platform === 'win32') return { file, args, options };
  // The runner stands outside the limits: it starts in no folder of the build, and takes no Node options that could name a file there.
  const { NODE_OPTIONS: nodeOptions, ...env } = options.env ?? process.env;
  if (nodeOptions !== undefined) env.COMPOSE_GROUP_NODE_OPTIONS = nodeOptions;
  return { file: process.execPath, args: [runner(), String(process.pid), scopedBuildWork() ? 'end' : 'keep', String(options.cwd ?? process.cwd()), file, ...args],
    options: { ...options, cwd: '/', env, killSignal: 'SIGTERM' } };
}

/** The program that was not on this machine, or null. */
export const missingProgram = stderr => /^compose-command-group: ENOENT (.*)/.exec(String(stderr ?? ''))?.[1] ?? null;

/** Like spawnSync of node:child_process, for a command in a group of its own. */
export function groupSync(argv, options) {
  const { file, args, options: own } = inGroup(argv, options);
  const result = spawnSync(file, args, own);
  const missing = result.status === 127 && missingProgram(result.stderr);
  if (missing) result.error = Object.assign(new Error('spawnSync ' + missing + ' ENOENT'), { code: 'ENOENT' });
  return result;
}
