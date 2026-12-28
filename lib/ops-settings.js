/**
 * ops-settings.js: the project settings that say where the operations records are and whose lines in them count.
 *
 *   ops_root          the folder with the operations records (`units`, `queues`, `status`, `coordination`). The same key
 *                     as in Cadence's own settings. Relative to the project, `~` is the home folder.
 *   decisionWriters   the sessions whose `OWNER` lines in the ledger are the owner's own words.
 *
 * `decisionWriters` only says how lines are READ. `ops_root` also names the queue that closing an owner question writes to
 * (`coordination/owner-queue.jsonl`). Who may answer an owner question is `ownerGateSessions` (lib/owner-gates.js) alone.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const LOG = '[ops-settings]';

const told = new WeakMap(); // logger -> what it was told: many readers ask for one setting, the person hears of it once
function tellOnce(warn, message) {
  if (!told.has(warn)) told.set(warn, new Set());
  if (told.get(warn).has(message)) return;
  told.get(warn).add(message);
  warn(message);
}

function readSettings(root, warn) {
  if (!root) return null;
  const file = join(root, '.compose', 'compose.json');
  try {
    const config = JSON.parse(readFileSync(file, 'utf8'));
    if (config && typeof config === 'object' && !Array.isArray(config)) return config;
    tellOnce(warn, `${LOG} WARNING ${file} is not a JSON object, so ops_root and decisionWriters were not read`);
  } catch (e) {
    if (e?.code !== 'ENOENT') tellOnce(warn, `${LOG} WARNING ${file} unreadable (${e.message}), so ops_root and decisionWriters were not read`);
  }
  return null;
}

// 1. The operations folder ----------------------------------------------------------------------------------------------

/** `ops_root` of a config that was already read, as an absolute path. Null when not set; a malformed value is null with one WARNING. */
export function opsRootIn(config, root, { env = process.env, warn = console.warn } = {}) {
  const raw = config?.ops_root;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || !raw.trim()) {
    tellOnce(warn, `${LOG} WARNING ops_root in ${join(root, '.compose', 'compose.json')} is not a folder path; using the usual folder`);
    return null;
  }
  const home = env.HOME || homedir();
  return resolve(root, raw === '~' ? home : raw.startsWith('~/') ? join(home, raw.slice(2)) : raw);
}

/** `ops_root` of `<root>/.compose/compose.json`, absolute, or null. The folder is not checked here: its reader reports it. */
export function opsRootOf(root, { env = process.env, warn = console.warn } = {}) {
  return opsRootIn(readSettings(root, warn), root, { env, warn });
}

/** The side files of the roadmap under `opsRoot`, relative to `workspace` like `roadmap.paths`. */
export function roadmapPathsUnder(opsRoot, workspace) {
  const under = (...parts) => relative(workspace, join(opsRoot, ...parts));
  return {
    workMap: under('status', 'work-map.md'),
    blockRules: under('status', 'work-map.blocks.json'),
    units: under('units'),
    queues: under('queues'),
  };
}

// 2. Whose ledger lines are the owner's own words ------------------------------------------------------------------------

/** The sessions that write the owner's words when `decisionWriters` is not set. */
export const DEFAULT_DECISION_WRITERS = Object.freeze(['owner-chat', 'desk-chat']);
/**
 * Writers that are scripts, not sessions: their lines are never decisions (`session_hop` "OWNER 17:2x" is a seat report),
 * and `decisionWriters` cannot name one.
 */
export const MACHINE_WRITERS = new Set([
  'auto-compact', 'inefficiency-flags', 'chain-auto', 'codex-credits', 'land-runner', 'auto-flush', 'land-auto',
  'cold-session-off', 'ready-idle-act', 'inflight-stall', 'unpark', 'battery-guard', 'spend-guard', 'remote-probe',
  'session_hop', 'resume_all', 'agent-done-close', 'unit_stamps', 'report-triage', 'job-wall-reroute', 'fsevents-watch',
  'outage-watch', 'stage20-switch', 'done-tab-closer', 'batch-review-leadless', 'auto_hop', 'watchdog', 'reboot_prep',
  'UTC', 'CLOUD-MISS', 'STEP',
]);
/** What no session name can hold, as the inside of a pattern's character class: it ends a name in a ledger line. */
export const NAME_END = '\\s:;,()[\\]"\'“”→';
/** A name the ledger's line grammar can carry: it starts with a letter, and its parts stand between single hyphens. */
const WRITER_NAME_RE = new RegExp(`^[A-Za-z][^${NAME_END}-]*(?:-[^${NAME_END}-]+)*$`);

/**
 * `decisionWriters` of the project settings (an array of session names), else the default. A malformed value falls back to
 * the default with a WARNING; entries that are no session name, or the name of a script, are dropped with one.
 * An empty array means no session: only a line that itself starts with OWNER is direct.
 */
export function decisionWriters(config, warn = console.warn) {
  const raw = config?.decisionWriters;
  if (raw === undefined || raw === null) return [...DEFAULT_DECISION_WRITERS];
  if (!Array.isArray(raw)) {
    tellOnce(warn, `${LOG} WARNING decisionWriters in .compose/compose.json is not an array of session names; using the default ${JSON.stringify(DEFAULT_DECISION_WRITERS)}`);
    return [...DEFAULT_DECISION_WRITERS];
  }
  const names = raw.filter((n) => typeof n === 'string' && WRITER_NAME_RE.test(n));
  if (names.length !== raw.length) tellOnce(warn, `${LOG} WARNING decisionWriters had ${raw.length - names.length} entry(ies) that are not session names; they were dropped`);
  const scripts = names.filter((n) => MACHINE_WRITERS.has(n));
  if (scripts.length) tellOnce(warn, `${LOG} WARNING decisionWriters names ${scripts.map((n) => JSON.stringify(n)).join(', ')}: a script writes under that name, so its lines are never decisions; dropped`);
  return names.filter((n) => !MACHINE_WRITERS.has(n));
}

/** `decisionWriters` of `<root>/.compose/compose.json`. */
export function decisionWritersOf(root, warn = console.warn) {
  return decisionWriters(readSettings(root, warn), warn);
}
