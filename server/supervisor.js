/**
 * Process supervisor for Compose.
 * Manages three independent processes:
 *   1. API server (port 4001) — Express + file-watcher + vision
 *   2. Agent server (port 4002) — SDK streaming, structured messages (Tier 1, immortal)
 *   3. Vite dev server (port 5195) — Frontend HMR
 *
 * Each process gets independent restart with exponential backoff.
 * If a process keeps crashing for > 1 minute, the supervisor gives up on it.
 *
 * Singleton enforcement: Uses an ownership record to ensure only one supervisor
 * runs. Same-project restarts replace the old process; cross-project starts must
 * be explicit takeovers.
 *
 * Compose ends only processes it can prove to be its own (server/port-owner.js). Any other program on one of its ports is left
 * alone, and Compose says in one sentence who holds the port and how to choose another one.
 */

import { fork, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPOSE_HOME, getTargetRoot, ensureDataDir } from './project-root.js';
import { wikiChildEnv, checkWikiConfig, readWikiConfig } from './wiki-routes.js';
import { remoteRefusal } from './remote-utils.js';
import { getSmartmemoryConfig } from '../lib/smartmemory-config.js';
import { VISION_STATE_UNREADABLE_EXIT } from '../lib/vision-state-guard.js';
import {
  decideSupervisorOwnership,
  readSupervisorRecord,
  writeSupervisorRecord,
} from './supervisor-ownership.js';
import {
  blockedSentence,
  endProcess,
  identifyProcess,
  inspectPort,
  nextFreePort,
  proveProcess,
  proveSupervisor,
} from './port-owner.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
console.log('[supervisor] Target project:', getTargetRoot());
const wikiCfg = checkWikiConfig(readWikiConfig(getTargetRoot()));
const smKeyEnv = getSmartmemoryConfig(getTargetRoot()).apiKeyEnv;
// Secret env vars only the API server keeps: the wiki owner token, the SmartMemory key (COMP-COCKPIT-WIRING-1) and the gate's Jev key.
const API_ONLY_ENV = [wikiCfg.ok ? wikiCfg.tokenEnv : null, typeof smKeyEnv === 'string' ? smKeyEnv : null, 'JEV_API_KEY'];
const PID_FILE = path.join(COMPOSE_HOME, '.compose-supervisor.pid');
const VITE_BIN = path.join(COMPOSE_HOME, 'node_modules', '.bin', 'vite');
const IS_SOURCE_CHECKOUT = fs.existsSync(path.join(COMPOSE_HOME, '.git'));

const PROCESSES = [
  {
    name: 'api-server',
    path: path.join(__dirname, 'index.js'),
    port: process.env.PORT || 4001,
    portEnv: 'PORT',
    type: 'fork',
  },
  {
    name: 'agent-server',
    path: path.join(__dirname, 'agent-server.js'),
    port: process.env.AGENT_PORT || 4002,
    portEnv: 'AGENT_PORT',
    type: 'fork',
  },
];

if (IS_SOURCE_CHECKOUT) {
  delete process.env.COMPOSE_PACKAGED_UI;
  if (!fs.existsSync(VITE_BIN)) {
    console.error(`[supervisor] Vite is required in a Compose source checkout but was not found at ${VITE_BIN}`);
    console.error(`[supervisor] Run \`npm install\` in ${COMPOSE_HOME}, then retry \`compose start\`.`);
    process.exit(1);
  }
  PROCESSES.push({
    name: 'vite',
    command: VITE_BIN,
    port: process.env.VITE_PORT || 5195,
    portEnv: 'VITE_PORT',
    type: 'spawn',
  });
} else {
  process.env.COMPOSE_PACKAGED_UI = '1';
  console.log('[supervisor] Packaged install: serving cockpit from dist/ through the API server');
}

const MIN_BACKOFF = 500;
const MAX_BACKOFF = 10_000;
const HEALTHY_THRESHOLD = 5_000;
const GIVE_UP_AFTER = 60_000; // stop retrying after 1 min of continuous failures

let stopping = false;

function ensureComposeApiToken() {
  if (!process.env.COMPOSE_API_TOKEN) {
    process.env.COMPOSE_API_TOKEN = crypto.randomBytes(24).toString('hex');
    console.log('[supervisor] Generated COMPOSE_API_TOKEN for this session');
  }
  // Expose the same token to Vite client code.
  process.env.VITE_COMPOSE_API_TOKEN = process.env.COMPOSE_API_TOKEN;
  // Expose AGENT_PORT so AgentStream.jsx can reach the right port
}

// --- Singleton enforcement: end only what is provably ours ---

const CHILD_STOP_MS = 10_000; // longer than the API server waits for the agents of its builds (lib/program-end.js)
const SUPERVISOR_STOP_MS = CHILD_STOP_MS + 5000; // longer than its own stopAll takes
const TAKEOVER = process.argv.includes('--takeover');
const samePath = (a, b) => path.resolve(a) === path.resolve(b);
/** Leftovers of other projects that share this installation: kept in the record so that they stay provable. */
let otherProjects = [];

function refuseStart(sentence) {
  console.error(`[compose] ${sentence}`);
  process.exit(1);
}

function checkPortNumbers() {
  const seen = new Map();
  for (const proc of PROCESSES) {
    const port = Number(proc.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      refuseStart(`Compose did not start: "${proc.port}" is not a port number, so set ${proc.portEnv} to a number between 1 and 65535`);
    }
    if (port && seen.has(port)) {
      refuseStart(`Compose did not start: ${seen.get(port)} and ${proc.portEnv} are both ${port}, and each needs a port of its own`);
    }
    proc.port = port;
    seen.set(port, proc.portEnv);
  }
}

/** The ports of `procs` that a program outside `ownPids` holds. */
async function blockedPorts(procs, ownPids = new Set()) {
  const blocked = [];
  for (const proc of procs) {
    const seen = proc.port ? await inspectPort(proc.port) : null;
    if (!seen) continue;
    const holders = seen.holders.filter(({ pid }) => !ownPids.has(pid));
    if (holders.length || !seen.holders.length) blocked.push({ ...seen, holders, env: proc.portEnv });
  }
  return blocked;
}

async function describeBlocked(blocked, lead) {
  const taken = PROCESSES.map((proc) => proc.port);
  const free = {};
  for (const { port, env } of blocked) taken.push(free[env] = await nextFreePort(port, taken));
  return blockedSentence(blocked, free, lead);
}

/**
 * Make room for this start. Every port is looked at first, so a refusal happens before anything of ours is stopped. Then the
 * previous supervisor and left-over children are ended, each proven again before each signal.
 */
async function makeRoom() {
  const record = readSupervisorRecord(PID_FILE);
  const targetRoot = getTargetRoot();
  const script = fileURLToPath(import.meta.url);
  const supervisorState = record && record.pid !== process.pid ? proveSupervisor(record, script) : 'gone';
  if (supervisorState === 'unknown') {
    refuseStart(`Compose did not start: an earlier Compose (process ${record.pid}) may still be running and could not be checked, so stop it in its own window and start again`);
  }
  // A number that now belongs to another program is a stale record.
  const decision = decideSupervisorOwnership({
    record,
    currentPid: process.pid,
    currentTargetRoot: targetRoot,
    takeover: TAKEOVER,
    processAlive: supervisorState === 'own',
  });

  if (decision.action === 'refuse') {
    console.error(
      `[supervisor] Refusing to start: supervisor PID ${decision.pid} is already serving ${decision.targetRoot}.`,
    );
    console.error(
      `[supervisor] Re-run with \`compose start --takeover\` to stop it and serve ${targetRoot}.`,
    );
    process.exit(1);
  }

  const mayEnd = (entry) => TAKEOVER || samePath(entry.targetRoot, targetRoot);
  const known = (record?.children ?? []).filter((entry) => proveProcess(entry) === 'own');
  const leftovers = known.filter(mayEnd);
  const others = known.filter((entry) => !mayEnd(entry));
  const replaces = decision.action === 'restart' || decision.action === 'takeover';

  if (replaces) {
    // An older Compose did not write its children down: a listener whose parent is that proven supervisor is its child.
    for (const proc of PROCESSES) {
      for (const { pid } of (proc.port && (await inspectPort(proc.port))?.holders) || []) {
        if (leftovers.some((entry) => entry.pid === pid)) continue;
        const now = identifyProcess(pid);
        if (now?.ppid === decision.pid && now.command) leftovers.push({ pid, startId: now.startId, script: now.command, targetRoot });
      }
    }
  }

  const blocked = await blockedPorts(PROCESSES, new Set(leftovers.map(({ pid }) => pid)));
  if (blocked.length) {
    const otherOnPort = blocked.some(({ holders }) => holders.some(({ pid }) => others.some((entry) => entry.pid === pid)));
    const sentence = await describeBlocked(blocked);
    refuseStart(otherOnPort
      ? `${sentence}, or, since it was left over by Compose in another project, end it with: compose start --takeover`
      : sentence);
  }

  if (replaces) {
    console.log(decision.action === 'takeover'
      ? `[supervisor] Taking over from ${decision.targetRoot} (PID ${decision.pid})...`
      : `[supervisor] Stopping the previous supervisor (PID ${decision.pid})...`);
    const startId = identifyProcess(decision.pid)?.startId;
    const prove = () => {
      const state = proveSupervisor(record, script);
      return state === 'own' && identifyProcess(decision.pid)?.startId !== startId ? 'other' : state;
    };
    if (!await endProcess(prove, decision.pid, { politeMs: SUPERVISOR_STOP_MS })) {
      refuseStart(`Compose did not start: the earlier Compose (process ${decision.pid}) did not stop, so stop it in its own window and start again`);
    }
    // It may have restarted a child while it was being stopped.
    for (const entry of readSupervisorRecord(PID_FILE)?.children ?? []) {
      if (mayEnd(entry) && !leftovers.some(({ pid }) => pid === entry.pid)) leftovers.push(entry);
    }
  }

  for (const entry of leftovers) {
    if (proveProcess(entry) !== 'own') continue;
    console.log(`[supervisor] Ending a part of an earlier Compose that was left over (PID ${entry.pid})...`);
    if (!await endProcess(() => proveProcess(entry), entry.pid)) {
      refuseStart(`Compose did not start: a part of an earlier Compose (process ${entry.pid}) did not stop`);
    }
  }

  const late = await blockedPorts(PROCESSES);
  if (late.length) refuseStart(await describeBlocked(late));
  otherProjects = others;
}

let ownStartId;
function writePidFile() {
  ownStartId ??= identifyProcess(process.pid)?.startId ?? '';
  const startId = ownStartId;
  if (!startId) console.warn('[supervisor] WARNING the start time of this Compose could not be read. The next start may ask you to stop it by hand.');
  writeSupervisorRecord(PID_FILE, {
    pid: process.pid,
    targetRoot: getTargetRoot(),
    startedAt: STARTED_AT,
    ...(startId ? { startId } : {}),
    children: [...otherProjects, ...PROCESSES.map((proc) => proc.entry).filter(Boolean)],
  });
}

/** Write down a child just started: the proof that lets a later start clean it up after a crash. */
function recordChild(proc) {
  const now = proc.child.pid ? identifyProcess(proc.child.pid) : null;
  proc.entry = now?.startId
    ? { pid: proc.child.pid, startId: now.startId, script: proc.path ?? proc.command, targetRoot: getTargetRoot() } : null;
  if (now?.unknown) {
    console.warn(`[supervisor] WARNING the start time of ${proc.name} could not be read. After a crash it has to be stopped by hand.`);
  }
  writePidFile();
}

/** Remove our own record, unless a later start has already replaced it or it still names processes that are left. */
function removePidFile() {
  if (readSupervisorRecord(PID_FILE)?.pid !== process.pid) return;
  if (otherProjects.length || PROCESSES.some((proc) => proc.entry)) { writePidFile(); return; }
  try { fs.unlinkSync(PID_FILE); } catch {}
}

const STARTED_AT = new Date().toISOString();
checkPortNumbers();
const refusal = remoteRefusal();
if (refusal) refuseStart(refusal); // before anything runs or is stopped: the server would refuse at each new try
await makeRoom();
ensureComposeApiToken();
ensureDataDir();

// Write our PID file
writePidFile();

// --- Process management ---

let pairOnStart = process.argv.includes('--pair-browser');
async function startProcess(proc) {
  if (stopping) return;
  const blocked = await blockedPorts([proc]);
  if (stopping) return;
  if (blocked.length) {
    const sentence = await describeBlocked(blocked, `Compose could not start its ${proc.name}`);
    if (proc.lastBlocked !== sentence) console.error(`[compose] ${sentence}`);
    proc.lastBlocked = sentence;
    retryLater(proc);
    return;
  }
  proc.lastBlocked = null;

  const startTime = Date.now();
  console.log(`[supervisor] Starting ${proc.name}...`);

  if (proc.type === 'fork') {
    const forkEnv = wikiChildEnv(proc.name, process.env, API_ONLY_ENV);
    if (proc.name !== 'api-server') {
      // agent-server stays 127.0.0.1 always — never gets remote-auth env
      delete forkEnv.COMPOSE_HOST;
      delete forkEnv.COMPOSE_REMOTE_AUTH;
    }
    const pair = proc.name === 'api-server' && pairOnStart && process.stdin.isTTY; // a private code only for a person at a terminal; the server itself has no keyboard
    if (pair) pairOnStart = false;
    // Without the keyboard: a build in the server would switch it to single keys, and Ctrl+C would no longer end Compose.
    proc.child = fork(proc.path, pair ? ['--pair-browser'] : [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: forkEnv });
  } else {
    proc.child = spawn(proc.command, [], {
      stdio: 'inherit',
      cwd: COMPOSE_HOME,
      env: wikiChildEnv(proc.name, process.env, API_ONLY_ENV),
    });
  }

  recordChild(proc);

  proc.child.on('exit', (code, signal) => {
    proc.entry = null;
    if (stopping) return;
    writePidFile();

    const uptime = Date.now() - startTime;
    console.error(`[supervisor] ${proc.name} exited (code: ${code}, signal: ${signal}, uptime: ${uptime}ms)`);
    proc.child = null;

    if (proc.name === 'api-server' && code === VISION_STATE_UNREADABLE_EXIT) {
      console.error('[supervisor] The project data file named above needs a repair. Compose stopped. Nothing is retried.');
      stopAll('SIGTERM', 1);
      return;
    }

    if (uptime > HEALTHY_THRESHOLD) {
      proc.backoff = MIN_BACKOFF;
      proc.firstFailTime = null;
      restartIn(proc);
    } else {
      retryLater(proc);
    }
  });
}

function restartIn(proc) {
  console.log(`[supervisor] Restarting ${proc.name} in ${proc.backoff}ms...`);
  setTimeout(() => startProcess(proc), proc.backoff);
}

/** Try again with a growing pause, for a minute at most. */
function retryLater(proc) {
  if (stopping) return;
  proc.backoff = Math.min((proc.backoff || MIN_BACKOFF) * 2, MAX_BACKOFF);
  if (!proc.firstFailTime) proc.firstFailTime = Date.now();
  if (Date.now() - proc.firstFailTime > GIVE_UP_AFTER) {
    console.error(`[supervisor] ${proc.name} has been failing for >1 min — giving up`);
    return;
  }
  restartIn(proc);
}

/** Politely first, then hard. Only children of this very process, by their handles, so no number can point at a stranger. */
function stopAll(sig, exitCode) {
  if (stopping) return;
  stopping = true;
  const live = PROCESSES.map((proc) => proc.child).filter((child) => child && child.exitCode === null && child.signalCode === null);
  const finish = () => { removePidFile(); process.exit(exitCode); };
  Promise.all(live.map((child) => new Promise((done) => child.once('exit', done)))).then(finish);
  for (const child of live) child.kill(sig);
  setTimeout(() => { for (const child of live) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, CHILD_STOP_MS);
  setTimeout(finish, CHILD_STOP_MS + 2000);
}

// Forward termination signals to all children, then exit cleanly
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    if (stopping) return; // Ctrl-C reaches this process twice: from the terminal and from `compose start`
    console.log(`[supervisor] ${sig} received, stopping all processes...`);
    stopAll('SIGTERM', 0); // the only signal on which the API server closes in order
  });
}

// Start all processes
for (const proc of PROCESSES) {
  proc.backoff = MIN_BACKOFF;
  proc.child = null;
  proc.firstFailTime = null;
  await startProcess(proc);
}
