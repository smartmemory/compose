/** Started by the engine for one command of a pipeline. The limits come from the build that started the engine. */
import { spawnSync } from 'node:child_process';
import { withoutCredentials } from '../command-environment.js';
import { protectionProblem } from './commands.js';

const [command] = process.argv.slice(2);
const [binary, ...limits] = JSON.parse(process.env.COMPOSE_GUARD_LIMITS);
const { status, signal, stderr, error } = spawnSync(binary, [...limits, '/bin/sh', '-c', command],
  { stdio: ['inherit', 'inherit', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: withoutCredentials(process.env) }); // the engine holds the logins of the agents
if (stderr) process.stderr.write(stderr);
const problem = error?.message ?? protectionProblem(stderr);
if (problem) console.error('Compose could not run “' + command + '” with the original project protected. ' + problem);
process.exitCode = status ?? (signal ? 128 : 1);
