/**
 * Starts the engine in a process group of its own: node stratum-own-group.js <command> [args].
 *
 * Ctrl+C and a closed window reach every program of a terminal at once. The engine has to outlive that moment, because only it
 * can end the agents and close the run. It still ends by itself when the program it serves is gone (its input closes).
 */
import { spawn } from 'node:child_process';

const [command, ...args] = process.argv.slice(2);
const engine = spawn(command, args, { stdio: 'inherit', detached: true });
engine.on('error', (error) => { console.error(`The engine could not be started: ${error.message}`); process.exit(127); });
engine.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGHUP']) process.on(signal, () => {});
process.on('SIGTERM', () => { try { process.kill(-engine.pid, 'SIGTERM'); } catch { process.exit(143); } }); // nothing left of it
