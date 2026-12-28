/**
 * project-rules.js: the one strict read of the two files that hold a project's rules for builds.
 *
 * A missing file means the ordinary defaults. A file that is there and cannot be read says nothing about the rules, so it is
 * never taken as "off": nothing starts, and a run that is already going holds the strict setting.
 *   .compose/data/settings.json   what a person set in Settings (approvals, tool rules, score, model)
 *   .compose/compose.json         the project's own configuration (checks, budgets, guards)
 */
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readComposeJson } from './compose-json.js';

export const RULES_UNREADABLE = 'PROJECT_RULES_UNREADABLE';
const SHOWN = { 'settings.json': '.compose/data/settings.json', 'compose.json': '.compose/compose.json' };

// 1. The refusal

/** The sentence names the file inside the project. The full path and the parse error go to the terminal only. */
export class ProjectRulesUnreadable extends Error {
  constructor(file, reason) {
    super(`The rules of this project are unknown: ${SHOWN[basename(file)] ?? basename(file)} is there but cannot be read. `
      + 'Nothing runs without them. Repair the file, or move it away to use the defaults, then start again.');
    this.name = 'ProjectRulesUnreadable';
    this.code = RULES_UNREADABLE;
    this.file = file;
    this.reason = reason;
  }
}

function unreadable(file, reason) {
  console.error(`[rules] WARNING ${file} cannot be read (${reason}). It is not taken as "off".`);
  return new ProjectRulesUnreadable(file, reason);
}

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

// 2. The reads

/**
 * What is saved in `<dataDir>/settings.json`, or {} when there is no file. An empty file is a damaged one (a write that was
 * cut off leaves one), not a missing one.
 * @throws {ProjectRulesUnreadable}
 */
export function readProjectSettings(dataDir) {
  const file = join(dataDir, 'settings.json');
  let value;
  try { value = JSON.parse(readFileSync(file, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw unreadable(file, err.message);
  }
  if (!isRecord(value)) throw unreadable(file, 'it does not hold settings');
  return value;
}

/** `.compose/compose.json`, or null when there is no file. @throws {ProjectRulesUnreadable} */
export function readProjectConfig(root) {
  const file = join(root, '.compose', 'compose.json');
  let config;
  try { config = readComposeJson(root); } catch (err) { throw unreadable(file, err.message); }
  if (config !== null && !isRecord(config)) throw unreadable(file, 'it does not hold a configuration');
  return config;
}

/** Asked before anything starts. @throws {ProjectRulesUnreadable} */
export function requireReadableRules(root) {
  readProjectConfig(root);
  readProjectSettings(join(root, '.compose', 'data'));
}

/**
 * One setting read again while a run is going, `strict` when the file broke since the run started.
 * @param {string} dataDir
 * @param {(settings: object) => any} pick
 * @param {any} strict
 */
export function settingOrStrict(dataDir, pick, strict) {
  try { return pick(readProjectSettings(dataDir)); } catch (err) {
    if (err.code !== RULES_UNREADABLE) throw err;
    console.warn('[rules] WARNING the settings broke while this run was going: the strict setting holds until the file is repaired.');
    return strict;
  }
}
