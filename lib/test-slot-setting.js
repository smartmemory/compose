/**
 * test-slot-setting.js: the command that a build runs its tests under, for a computer that lets only so many tests run at once.
 * The person names it in a file of their own, outside every project: ~/.compose/settings/test-slot.json. No command of a build can
 * write there (build-work/limits.js). Nothing named: tests run as they always did. Contract: docs/configuration.md.
 */
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const WAIT_MINUTES = 30;
const LONGEST_WAIT_MINUTES = 24 * 60;

/** The person's settings for this computer. It is made when it is missing: a sandbox can only protect what is there. */
export function settingsFolder() {
  const folder = join(homedir(), '.compose', 'settings');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return realpathSync(folder);
}

const inTests = () => process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
/** A test run of Compose itself names another file, so that it never asks the limiter of the person who runs it. */
export const settingFile = () => (inTests() && process.env.COMPOSE_TEST_SLOT_FILE) || join(settingsFolder(), 'test-slot.json');

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function check(entry, names, where) {
  if (!isObject(entry)) throw new Error(where + ' has to be an object');
  const unknown = Object.keys(entry).find(name => !names.includes(name));
  if (unknown) throw new Error(where + ' has the unknown entry “' + unknown + '”');
  const { command, waitMinutes } = entry;
  if (command !== undefined && command !== null && !(Array.isArray(command) && command.length && command.every(word => typeof word === 'string') && command[0])) {
    throw new Error('command in ' + where + ' has to be a list of words, the program first');
  }
  if (waitMinutes !== undefined && !(typeof waitMinutes === 'number' && waitMinutes > 0 && waitMinutes <= LONGEST_WAIT_MINUTES)) {
    throw new Error('waitMinutes in ' + where + ' has to be a number above 0 and at most ' + LONGEST_WAIT_MINUTES);
  }
}

const real = path => { try { return realpathSync(path); } catch { return path; } };

function entryOf(projects, project) {
  if (!isObject(projects)) throw new Error('projects has to be an object');
  for (const [folder, entry] of Object.entries(projects)) {
    if (!isAbsolute(folder)) throw new Error('“' + folder + '” in projects has to be a full path');
    check(entry, ['command', 'waitMinutes'], '“' + folder + '”');
  }
  return Object.entries(projects).find(([folder]) => real(folder) === real(project))?.[1] ?? {};
}

/**
 * The command for this project, or null when none is named. What a project says goes before what the computer says, and a project
 * with the command null needs no slot. Throws when the file is there and cannot be understood: that is unknown, not "none".
 */
export function testSlotSetting(project, file = settingFile()) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const { projects = {}, ...computer } = (() => {
    const saved = JSON.parse(text);
    check(saved, ['command', 'waitMinutes', 'projects'], 'the file');
    return saved;
  })();
  const { command, waitMinutes = WAIT_MINUTES } = { ...computer, ...entryOf(projects, project) };
  return command ? { command, waitMinutes } : null;
}
