/**
 * Whether this machine carries the optional operations sources (seat usage, unit queues, decisions ledger) that some
 * cockpit panels read. Most installations have none of them: there, their absence is the normal state and not a fault.
 */
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';

const MARKERS = [
  ['work', 'SmartMemory', 'ops'],
  ['.claude', 'scripts', 'usage_watch.py'],
];
// A source that somebody points Compose at is a setup too: when it is missing, they want to hear about it.
const OVERRIDE = /^COMPOSE_(FLEET|RIBBON|OPS_STATUS|USAGE_WATCH|SPEND_ATTR|API_CREDIT|PROCESS|EFFORTS|DECISIONS|UNIT_INDEX|UNIT_RECORD|OWNER_QUEUE|HOP_GOVERNOR|ESTIMATE|LAUNCH_(EVENTS|SCRIPTS))/;
const MISSING = /^reader missing: |dir not found|stamp file not found|ENOENT.*'~\/(work|\.claude|\.cadence)\//;

const named = new Map(); // home -> operations folders that project settings name (`ops_root`) for it
/**
 * A folder that somebody names in the settings is a setup too, also when it is not there: its readers then say so. The name
 * speaks for what is read from that folder under that home, and for nothing else.
 */
export function nameOpsFolder(path, home = homedir()) {
  if (!path) return;
  if (!named.has(home)) named.set(home, new Set());
  named.get(home).add(path);
}
const inNamedFolder = (path, home) => [...(named.get(home) ?? [])].some((folder) => path === folder || path.startsWith(folder + sep));

const hasOpsFiles = (home) => named.has(home) || MARKERS.some((parts) => existsSync(join(home, ...parts)));
/**
 * Whether the computer's operations files speak for `path`. The usual operations folder speaks for every source. The seat
 * reader speaks only for the scripts beside it: whoever has it need not keep wave claims or a work map (A06-N3).
 */
const opsFilesCover = (path, home) => {
  const [folder, reader] = MARKERS.map((parts) => join(home, ...parts));
  return inNamedFolder(path, home) || existsSync(folder) || (existsSync(reader) && dirname(path) === dirname(reader));
};

export function hasOpsSetup(env = process.env, home = homedir()) {
  return Object.keys(env).some((key) => env[key] && OVERRIDE.test(key)) || hasOpsFiles(home);
}

const seen = new Set(); // sources that were there at some reading of this process
const isMissing = (path) => {
  try { statSync(path); return false; } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ENOTDIR'; }
};

/**
 * True when nobody ever had this source: it is not there, no reading of this process saw it, none of `settings` (the
 * variables that name it) is set, and no operations files of the computer speak for it. Its absence is then no fault and is not
 * named. `machine: false` is for a source inside the project, which the computer's operations files say nothing about.
 * Ask at every reading, so that a source that goes away later is a fault.
 */
export function neverHad(path, settings = [], env = process.env, { machine = true } = {}) {
  if (!isMissing(path)) { seen.add(path); return false; }
  return !seen.has(path) && !settings.some((key) => env[key]) && !(machine && opsFilesCover(path, env.HOME || homedir()));
}

/**
 * True for the console warning about an operations source that does not exist on a machine without such a setup. The
 * panel itself still shows the source as unavailable. Any other fault, and any logger but the console, is reported.
 */
export function isExpectedAbsence(warn, reason) {
  return warn === console.warn && MISSING.test(reason) && !hasOpsSetup();
}
