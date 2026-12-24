/**
 * port-owner.js: who holds a port, and is a process provably ours.
 *
 * Compose may end only a process it started itself. The proof is the process number AND the moment the system says that process
 * began AND the Compose file it runs, all three as written down when it was started: a number alone can belong to another program
 * by now. Whatever is not proven is never signalled. A tool that is missing or slow proves nothing.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';

const TOOL_TIMEOUT_MS = 5000;
const POLL_MS = 100;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// 1. System tools

/** Run a read-only system tool. `problem`: null, 'missing', 'slow' or 'failed'. */
export function runTool(command, args, timeout = TOOL_TIMEOUT_MS) {
  const run = (file) => spawnSync(file, args, {
    encoding: 'utf8', timeout, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
  });
  let result = run(command);
  // /usr/sbin is not on every PATH.
  for (const dir of ['/usr/sbin', '/usr/bin', '/bin']) {
    if (result.error?.code !== 'ENOENT') break;
    result = run(`${dir}/${command}`);
  }
  const problem = result.error?.code === 'ENOENT' ? 'missing'
    : result.error?.code === 'ETIMEDOUT' ? 'slow'
      : result.error || result.status === null ? 'failed' : null;
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', status: result.status, problem };
}

// 2. Who is this process

/**
 * `{pid, ppid, startId, command}` of a living process, null when it is gone, `{unknown: true}` when it cannot be told.
 * The command line stays inside this process: it can carry secrets, so it is never printed.
 */
export function identifyProcess(pid, tool = runTool) {
  if (process.platform === 'linux' && tool === runTool) return identifyFromProc(pid);
  const { stdout, stderr, status, problem } = tool('ps', ['-ww', '-o', 'ppid=,stat=,lstart=,command=', '-p', String(pid)]);
  if (problem) return { unknown: true };
  if (!stdout.trim()) return status === 1 && !stderr.trim() ? null : { unknown: true };
  const found = /^\s*(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/s.exec(stdout.trimEnd());
  if (!found) return { unknown: true };
  if (found[2].startsWith('Z')) return null;
  return { pid, ppid: Number(found[1]), startId: found[3].replace(/\s+/g, ' '), command: found[4] };
}

// ps on Linux works the start time out again on every call and can be a second off, so read the kernel's own number.
function identifyFromProc(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z' || fields[0] === 'X') return null;
    const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
    const command = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').trim();
    return { pid, ppid: Number(fields[1]), startId: `${boot}:${fields[19]}`, command };
  } catch (err) {
    return err?.code === 'ENOENT' || err?.code === 'ESRCH' ? null : { unknown: true };
  }
}

/** Compare a written-down process `{pid, startId, script}` with the living one: 'own', 'gone', 'other' or 'unknown'. */
export function proveProcess(entry, identify = identifyProcess) {
  const now = identify(entry.pid);
  if (!now) return 'gone';
  if (now.unknown) return 'unknown';
  return Boolean(entry.startId) && now.startId === entry.startId && Boolean(entry.script) && now.command.includes(entry.script)
    ? 'own' : 'other';
}

/** The supervisor named by an ownership record. A record of an older Compose has no start moment: its full file path must match. */
export function proveSupervisor(record, script, identify = identifyProcess) {
  if (record.startId) return proveProcess({ ...record, script: 'supervisor.js' }, identify);
  const now = identify(record.pid);
  if (!now) return 'gone';
  if (now.unknown) return 'unknown';
  const run = /^(?:.*\/)?node(?:\s+--\S+)*\s+(.*)$/s.exec(now.command)?.[1] ?? '';
  if (run === script || run.startsWith(`${script} `)) return 'own';
  // `node server/supervisor.js`: a Compose, but not provably this one.
  return /^server\/supervisor\.js(\s|$)/.test(run) ? 'unknown' : 'other';
}

/** End a proven process: politely, then hard, proven again before each signal. True when it is gone. */
export async function endProcess(prove, pid, { politeMs = 5000, hardMs = 2000, kill = process.kill.bind(process) } = {}) {
  for (const [signal, wait] of [['SIGTERM', politeMs], ['SIGKILL', hardMs]]) {
    const state = prove();
    if (state !== 'own') return state !== 'unknown';
    try { kill(pid, signal); } catch (err) { if (err?.code !== 'ESRCH') return false; }
    for (const end = Date.now() + wait; Date.now() < end;) {
      await sleep(POLL_MS);
      const after = prove();
      if (after === 'gone' || after === 'other') return true;
    }
  }
  return false;
}

// 3. Who holds this port

/** Every listener the system names on a TCP port, IPv4 and IPv6. */
export function portHolders(port, tool = runTool) {
  const { stdout, stderr, status, problem } = tool('lsof', ['-w', '-nP', '+c', '0', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'pc']);
  if (problem) return { holders: [], problem };
  const holders = [];
  for (const line of stdout.split('\n')) {
    if (line[0] === 'p' && Number(line.slice(1)) > 0) holders.push({ pid: Number(line.slice(1)), name: '' });
    else if (line[0] === 'c' && holders.length) holders.at(-1).name = plainName(line.slice(1));
  }
  // lsof answers 1 without a word when nothing listens.
  return { holders, problem: !holders.length && status !== 0 && stderr.trim() ? 'failed' : null };
}

const plainName = (raw) => raw.replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/[^\x20-\x7e\u00a0-\uffff]/g, '').trim();

const LOOPBACK = ['127.0.0.1', '::1'];

/** True when something is on the port, whether or not the system names it. Loopback only: a wider bind can raise a firewall question. */
export async function portInUse(port, hosts = LOOPBACK) {
  for (const host of hosts) {
    if (await bindFails(port, host) || await connectAnswers(port, host)) return true;
  }
  return false;
}

const bindFails = (port, host) => new Promise((done) => {
  const probe = net.createServer();
  probe.once('error', (err) => done(err.code === 'EADDRINUSE'));
  probe.listen({ port, host, exclusive: true }, () => probe.close(() => done(false)));
});

const connectAnswers = (port, host) => new Promise((done) => {
  const socket = net.connect({ port, host });
  const end = (answer) => { socket.destroy(); done(answer); };
  socket.setTimeout(1000, () => end(true)); // a listener too busy to answer still holds the port
  socket.once('connect', () => end(socket.localPort !== port)); // a loopback socket can meet itself
  socket.once('error', () => end(false));
});

/** null when the port is free, else `{port, holders, problem}`. No named holder means that it could not be told who it is. */
export async function inspectPort(port, { tool = runTool, inUse = portInUse } = {}) {
  let seen;
  for (let attempt = 0; attempt < 2; attempt++) { // one that arrived between the two looks is named by the second
    seen = portHolders(port, tool);
    if (seen.holders.length) return { port, holders: seen.holders, problem: null };
    if (!await inUse(port)) return null;
    if (seen.problem) break;
  }
  return { port, holders: [], problem: seen.problem ?? 'hidden' };
}

// 4. Words

const WHY_UNNAMED = {
  missing: 'the system tool lsof is missing',
  slow: 'the system tool lsof did not answer in time',
  failed: 'the system tool lsof failed',
  hidden: 'the system does not name it to this account',
};
const and = (parts) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

/**
 * One sentence: which program holds which port, and how to choose another one.
 * `blocked`: `[{port, holders, problem, env}]`, `free`: `{env: port}` with a free port for each.
 */
export function blockedSentence(blocked, free, lead = 'Compose did not start', command = 'compose start') {
  const held = blocked.map(({ port, holders, problem }) => `port ${port} is in use by ${holders.length
    ? and(holders.map(({ pid, name }) => `${name || 'a program without a name'} (process ${pid})`))
    : `a program that Compose could not identify (${WHY_UNNAMED[problem] ?? WHY_UNNAMED.failed})`}`);
  const choice = blocked.map(({ env }) => `${env}=${free[env]}`).join(' ');
  return `${lead}: ${and(held)}, and Compose left it running; to choose another port, run: ${choice} ${command}`;
}

/** The next free port after `port` that is not in `taken`. */
export async function nextFreePort(port, taken, look = portInUse) {
  for (let next = port + 1; next < Math.min(port + 50, 65536); next++) {
    if (!taken.includes(next) && !await look(next)) return next;
  }
  return port + 100 < 65536 ? port + 100 : 4100;
}
