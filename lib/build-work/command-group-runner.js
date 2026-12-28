/**
 * Runs one command in a process group of its own and ends the whole group when this program is told to stop. A caller that waits
 * with spawnSync can only end the program it started: the shell died at a time limit, and what the shell had started went on writing.
 * It ends the group too when its caller is gone: a killed Compose says goodbye to nobody, and the next one takes over the copy.
 * Stands outside the limits of a build and loads no code but its own. Started by command-group.js only.
 */
import { spawn } from 'node:child_process';
import { constants } from 'node:os';

const [caller, leftovers, cwd, file, ...args] = process.argv.slice(2);
const LOOK_EVERY_MS = 200;
const { COMPOSE_GROUP_NODE_OPTIONS: nodeOptions, ...env } = process.env;
if (nodeOptions !== undefined) env.NODE_OPTIONS = nodeOptions; // it is meant for the command, not for this program

let child;
const signalGroup = signal => { try { process.kill(-child.pid, signal); return true; } catch { return false; } }; // false: nobody is left

function leaveBy(signal) {
  process.removeAllListeners(signal);
  process.kill(process.pid, signal);
  setTimeout(() => process.exit(128 + constants.signals[signal]), 50); // Node ignores some signals, SIGPIPE for one
}

// 1. Told to stop: a time limit, too much output, or Ctrl-C
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {
  if (child?.pid) signalGroup('SIGKILL');
  leaveBy(signal);
});

// 2. The caller was killed. Nobody can tell this program, so it looks: an orphan has another parent.
const orphaned = () => process.ppid !== Number(caller);
function endWithCaller() {
  if (!orphaned()) return;
  if (child?.pid) signalGroup('SIGKILL');
  process.exit(128 + constants.signals.SIGKILL);
}

// 3. The command ended by itself. What it left behind may finish its last line, and is then ended too when the caller wants that.
async function endLeftovers() {
  for (let waited = 0; waited < 250 && signalGroup(0); waited += 25) await new Promise(done => setTimeout(done, 25));
  signalGroup('SIGKILL');
}

endWithCaller(); // it may have died before this program was ready
setInterval(endWithCaller, LOOK_EVERY_MS).unref();
child = spawn(file, args, { cwd, env, detached: true, stdio: 'inherit' });
child.on('error', error => {
  process.stderr.write('compose-command-group: ' + error.code + ' ' + file + '\n');
  process.exitCode = 127;
});
child.on('exit', async (code, signal) => {
  if (leftovers === 'end') await endLeftovers();
  if (signal) leaveBy(signal); else process.exit(code);
});
