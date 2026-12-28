/**
 * own-ports.js: which ports the running Compose uses, so that no command of a build is let through to them
 * (build-work/limits.js). The server writes them down when it starts, in a folder of the person that a build cannot write.
 * They are the ports in use, also of a Compose that was started with others or from another installation.
 */
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const NAME = /^(\d+)\.json$/;
const isPort = port => Number.isInteger(port) && port > 0 && port < 65536;

export function runningFolder() {
  const folder = join(homedir(), '.compose', 'running');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return realpathSync(folder);
}

const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
};

/** What this environment says Compose uses: the API, the agent server and, from a source folder, the page's own server. */
export const configuredPorts = (env = process.env) => [Number(env.PORT) || 4001, Number(env.AGENT_PORT) || 4002,
  ...(env.COMPOSE_PACKAGED_UI === '1' ? [] : [Number(env.VITE_PORT) || 5195])];

/** The server says at its start which ports it uses, and takes that back when it ends. */
export function announcePorts(ports = configuredPorts()) {
  try {
    const folder = runningFolder();
    for (const name of readdirSync(folder)) { // what an ended server left behind
      const pid = Number(NAME.exec(name)?.[1]);
      if (pid && !alive(pid)) rmSync(join(folder, name), { force: true });
    }
    const file = join(folder, process.pid + '.json');
    writeFileSync(file + '.new', JSON.stringify({ ports }), { mode: 0o600 });
    renameSync(file + '.new', file);
    process.once('exit', () => rmSync(file, { force: true }));
  } catch (error) {
    console.warn('[compose] WARNING the ports of this server could not be written down, so commands of a build can reach it: ' + error.message);
  }
}

let warned = false;

/** The ports of every Compose that runs now. When they cannot be read, the configured ones and one warning. */
export function ownPorts() {
  try {
    const folder = runningFolder();
    const files = readdirSync(folder).filter(name => NAME.test(name) && alive(Number(NAME.exec(name)[1])));
    const ports = files.flatMap(name => readPorts(join(folder, name)));
    return [...new Set(ports)].sort((a, b) => a - b);
  } catch (error) {
    const ports = configuredPorts().filter(isPort);
    if (!warned) console.warn('[build] WARNING: which ports the running Compose uses could not be read (' + error.message + '). Commands of a build are kept from ' + ports.join(', ') + ' only.');
    warned = true;
    return ports;
  }
}

function readPorts(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return []; // that server has just ended
    throw error;
  }
  const { ports } = JSON.parse(text);
  if (!Array.isArray(ports) || !ports.every(isPort)) throw new Error('unexpected content in ' + file);
  return ports;
}
