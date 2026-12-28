/**
 * unfinished-runs.js: runs whose agents may still work, one file per run.
 *
 * active-build.json names one run only: the next build writes over it. What it said about an earlier run would be lost, and with it
 * the reason to hold a start. So a run gets a file of its own here, and only the proven end of its agents removes it.
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const FOLDER = 'unfinished-runs';

/** The words "Refusing to start" are read by the start route, which answers 409. */
export class EarlierAgentsLeft extends Error {
  constructor(message) {
    super(message);
    this.name = 'EarlierAgentsLeft';
    this.code = 'EARLIER_AGENTS_LEFT';
  }
}

/**
 * The engine starts nothing while an earlier agent or command of the same step works, whether a run is taken up or goes on. Its
 * run stays open. The error for the person; any other error comes back as it is.
 */
export function refusedAtWork(error) {
  if (error?.code !== 'STEP_AT_WORK') return error;
  console.warn(`[build] The engine started nothing: ${error.message}`);
  return new EarlierAgentsLeft('Refusing to start: an earlier agent or command of this build is still at work. Wait a moment and try '
    + 'again, or stop the build. If neither helps, close the terminal window or program it runs in, or restart the computer.');
}

// 1. The computer since it was last switched on. No agent lives through a restart, whatever the engine still has on its books.

let boot;
function bootSession() {
  if (boot !== undefined) return boot;
  try {
    boot = (process.platform === 'darwin'
      ? execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', timeout: 2000 })
      : readFileSync('/proc/sys/kernel/random/boot_id', 'utf8')).trim() || null;
  } catch { boot = null; } // not told: then only the engine can prove the end
  return boot;
}

// 2. The files

const fileOf = (dataDir, flowId) => join(dataDir, FOLDER, `${encodeURIComponent(flowId)}.json`);

function readRun(file, flowId) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try { return { featureCode: null, stopped: true, ...JSON.parse(text), flowId }; } catch {
    console.warn('[build] WARNING: the note about an earlier run could not be read. Its run is asked for its end like a stopped one.');
    return { featureCode: null, flowId, stopped: true };
  }
}

/**
 * Remember a run until its end is proven.
 * `stopped` true: it was asked to end and the end of its agents was not seen, so nothing starts in this project.
 * false: another build took its place in active-build.json. It may be alive and well, so only its own feature asks for it.
 */
export function keepRun(dataDir, { flowId, featureCode, specPath, implementerAgent, reviewerAgent, pid, pidStartId, pidSeenAt, mode }, { stopped }) {
  if (!flowId) return;
  const file = fileOf(dataDir, flowId);
  const known = readRun(file, flowId);
  if (known && (known.stopped || !stopped)) return;
  mkdirSync(join(dataDir, FOLDER), { recursive: true });
  writeFileSync(join(dataDir, FOLDER, '.gitignore'), '*\n'); // never part of a change, like the start claims
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, JSON.stringify({
    featureCode: featureCode ?? null, flowId, stopped, since: new Date().toISOString(), boot: bootSession(),
    pid, pidStartId, pidSeenAt, mode, // its program: an approval it waits for is open only while that program lives
    ...(specPath && { specPath, implementerAgent, reviewerAgent }), // what it runs: its past build is written after its record is gone
  }, null, 2));
  renameSync(tmp, file);
}

/** Its end is proven, or the engine took it up again (it does so only when no earlier agent works). */
export function forgetRun(dataDir, flowId) {
  if (flowId) rmSync(fileOf(dataDir, flowId), { force: true });
}

/** Every remembered run of the project. */
export function unfinishedRuns(dataDir) {
  let names;
  try { names = readdirSync(join(dataDir, FOLDER)); } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return names.filter((name) => name.endsWith('.json'))
    .map((name) => readRun(join(dataDir, FOLDER, name), decodeURIComponent(name.slice(0, -'.json'.length)))).filter(Boolean);
}

/** The computer was restarted after the run was remembered: none of its agents is left. */
export function endedByRestart(dataDir, flowId) {
  const known = flowId && readRun(fileOf(dataDir, flowId), flowId);
  return Boolean(known?.boot && bootSession() && known.boot !== bootSession());
}
