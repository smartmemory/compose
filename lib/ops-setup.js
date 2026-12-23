/**
 * Whether this machine carries the optional operations sources (seat usage, unit queues, decisions ledger) that some
 * cockpit panels read. Most installations have none of them: there, their absence is the normal state and not a fault.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MARKERS = [
  ['reg', 'my', 'SmartMemory', 'smart-memory-ops'],
  ['.claude', 'scripts', 'usage_watch.py'],
];
// A source that somebody points Compose at is a setup too: when it is missing, they want to hear about it.
const OVERRIDE = /^COMPOSE_(FLEET|RIBBON|OPS_STATUS|USAGE_WATCH|SPEND_ATTR|API_CREDIT|PROCESS|EFFORTS|DECISIONS|UNIT_INDEX|UNIT_RECORD|OWNER_QUEUE|HOP_GOVERNOR|ESTIMATE|LAUNCH_(EVENTS|SCRIPTS))/;
const MISSING = /^reader missing: |dir not found|stamp file not found|ENOENT.*'~\/(reg\/my|\.claude|\.cadence)\//;

export function hasOpsSetup(env = process.env, home = homedir()) {
  return Object.keys(env).some((key) => env[key] && OVERRIDE.test(key)) || MARKERS.some((parts) => existsSync(join(home, ...parts)));
}

/**
 * True for the console warning about an operations source that does not exist on a machine without such a setup. The
 * panel itself still shows the source as unavailable. Any other fault, and any logger but the console, is reported.
 */
export function isExpectedAbsence(warn, reason) {
  return warn === console.warn && MISSING.test(reason) && !hasOpsSetup();
}
