/**
 * record-sandbox.js: one throwaway folder for a test whose readers would otherwise fall back to this computer's own records.
 * The test makes the folder, writes made-up records into it and names every path. Nothing is searched for, and a path that
 * is not named, or lies outside the folder, is an error: there is no fallback.
 */
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every variable that names a home, record or reader path of the fleet route. */
export const FLEET_RECORD_PATHS = [
  'HOME', 'COMPOSE_FLEET_SM_STATUS', 'COMPOSE_FLEET_STRATUM_BIN', 'COMPOSE_FLEET_OWNER_QUEUE', 'COMPOSE_FLEET_CADENCE_SHADOW',
  'COMPOSE_FLEET_CADENCE_SNAPSHOT', 'COMPOSE_FLEET_DETACHED_DIR', 'COMPOSE_FLEET_JOBS_DIR', 'COMPOSE_FLEET_WORKTREES_DIR',
];

/**
 * The fleet route's paths, all inside `root`: copies of the fixture readers and empty record folders. The Cadence snapshot
 * and the owner-queue program are named but not made, so they read as absent.
 */
export function fleetRecordEnv(root) {
  // A plain join: under Vite, `new URL(…, import.meta.url)` is rewritten and is no file path.
  const fixtures = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'fleet');
  const readers = join(root, 'fleet-readers');
  const folder = (name) => { const path = join(root, name); mkdirSync(path, { recursive: true }); return path; };
  mkdirSync(readers, { recursive: true });
  for (const name of ['sm-status.mjs', 'sm-status.json', 'stratum.mjs', 'shadow.jsonl']) copyFileSync(join(fixtures, name), join(readers, name));
  return {
    HOME: folder('home'),
    COMPOSE_FLEET_SM_STATUS: join(readers, 'sm-status.mjs'),
    COMPOSE_FLEET_STRATUM_BIN: join(readers, 'stratum.mjs'),
    COMPOSE_FLEET_OWNER_QUEUE: join(root, 'no-owner-queue.py'),
    COMPOSE_FLEET_CADENCE_SHADOW: join(readers, 'shadow.jsonl'),
    COMPOSE_FLEET_CADENCE_SNAPSHOT: join(root, 'no-cadence-snapshot.json'),
    COMPOSE_FLEET_DETACHED_DIR: folder('detached'),
    COMPOSE_FLEET_JOBS_DIR: folder('jobs'),
    COMPOSE_FLEET_WORKTREES_DIR: folder('worktrees'),
  };
}

/**
 * Points this process's own HOME and project at a new sandbox, so that a default nobody named falls inside it too. Call it
 * BEFORE importing server modules (with `await import`): some resolve those folders as they load. Removed on exit.
 */
export function isolateProcess(prefix) {
  const box = makeRecordSandbox(prefix);
  process.env.HOME = join(box.root, 'home');
  process.env.COMPOSE_TARGET = join(box.root, 'project');
  for (const path of [process.env.HOME, process.env.COMPOSE_TARGET]) mkdirSync(path);
  process.on('exit', box.remove);
  return box;
}

/** Throws unless each of `names`, missing or pointing outside `root`, stops with its own name. */
export function checkPathsAreRequired(env, root, names) {
  for (const name of names) {
    for (const [value, words] of [['', 'is not set'], [tmpdir(), 'is not inside']]) {
      let said = '';
      try { requireSandboxPaths({ ...env, [name]: value }, root, names); } catch (error) { said = error.message; }
      if (!said.includes(`${name} ${words}`)) throw new Error(`record sandbox: ${name} was accepted although it ${words}`);
    }
  }
}

export function makeRecordSandbox(prefix) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) };
}

// Some fixtures intentionally name absent files. Check the existing prefix
// too, including a final link. A broken link is not an absent fixture.
function insideSandbox(root, value) {
  const inside = path => !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
  const local = relative(root, value);
  if (!isAbsolute(value) || value.split(sep).includes('..') || !inside(local)) return false;
  const base = realpathSync(root);
  let cursor = base;
  for (const part of local.split(sep)) {
    cursor = join(cursor, part);
    if (!lstatSync(cursor, { throwIfNoEntry: false })) break;
    try {
      if (!inside(relative(base, realpathSync(cursor)))) return false;
    } catch { return false; }
  }
  return true;
}

/** `env`, once each of `names` is set in it to a path inside `root`. */
export function requireSandboxPaths(env, root, names) {
  if (!root) throw new Error('record sandbox: no sandbox folder is named. The test does not look for live records.');
  for (const name of names) {
    const value = env[name];
    if (!value) throw new Error(`record sandbox: ${name} is not set. The test does not look for live records.`);
    if (!insideSandbox(root, value)) {
      throw new Error(`record sandbox: ${name} is not inside the folder the test made: ${value}`);
    }
  }
  return env;
}
