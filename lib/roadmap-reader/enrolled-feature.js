// The features of an enrolled roadmap by code, for readers that otherwise know only the feature folders and ROADMAP.md
// (Validate, QA scope). A roadmap that cannot be read is said, never taken for "not there".
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileVersion } from './file-version.js';
import { firstGap, inside, settled, SETTLED_MS } from './portfolio.js';
import { readRecords } from './snapshot.js';

export const ROADMAP_UNREADABLE = 'The enrolled roadmap cannot be read right now.';

/** Why a completion finds no feature folder for `code`: it is unknown, or it is kept in the enrolled roadmap. */
export function noFeatureFolder(root, code) {
  const { byCode, shared, fault } = enrolledFeatures(root);
  if (shared.has(code)) return sharedName(code, shared.get(code));
  if (byCode.has(code)) return `feature "${code}" is kept in the enrolled roadmap, so its completion is recorded there: open it in Roadmap, ` +
    `"Record completed work", or run compose roadmap complete ${code}`;
  return `feature "${code}" not found` + (fault ? '. ' + fault : '');
}

/** One short name, several projects: which of them is meant is for the caller to say. */
export const sharedName = (code, projects) => `${code} is in more than one project: ${projects.join(', ')}. Name it with its project.`;

/** The record that `project` keeps under this short name, never the one of another project. null when it keeps none or is not in the roadmap. */
export function recordIn({ byCode }, project, code) {
  return byCode.get(project + ':' + code) ?? null;
}

// The last good reading of each root, with and without absent projects, and the stamps it was read under. Replaced, never added to.
const kept = new Map();
// The records of the last good reading of each root, each under the stamps of its own files. After a change only the others are read.
const keptRecords = new Map();

/** The stamp of a settings file, followed through a link as its reader does. null = it is not there. */
function settingStamp(file) {
  try {
    const real = realpathSync(file);
    return fileVersion(real) + ':' + real;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Runs a look at the stamps. One that cannot be read is said, and the roadmap is then read in full. */
function looked(look) {
  try {
    return look();
  } catch (error) {
    console.warn('[roadmap] WARNING: the last reading of the enrolled roadmap could not be reused, so it is read in full: ' + error.message);
    return null;
  }
}

/** The folders and files the projects name are still there and still of their kind, by the check the reading itself makes. */
function placesHold(root, { products, projects }) {
  for (const { product, resources, records, absent } of projects) {
    const at = products.find((one) => one.id === product).root;
    if (absent) {
      if (!firstGap(root, [at, records])) return false;
      continue;
    }
    const home = inside(root, at);
    for (const resource of resources) inside(home, resource.path, resource.kind);
    inside(home, records);
  }
  return true;
}

const unchanged = (last, { root, settings }) => last?.settings.every((stamp, i) => stamp === settings[i]) &&
  [...last.versions].every(([file, stamp]) => fileVersion(file) === stamp) && placesHold(root, last.portfolio);

function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(frozen);
  return value;
}

/** Every caller gets maps of its own. The records in them are shared, so they are frozen. */
const handedOut = (reading) => ({ ...reading, byCode: new Map(reading.byCode), shared: new Map(reading.shared) });

/**
 * @param {string} root
 * @returns {{ enrolled: boolean, byCode: Map<string, object>, shared: Map<string, string[]>, fault: string|null }}
 *   byCode holds each record under its code and its earlier names, alone and as project:name. A name that means records of
 *   several projects is not in byCode but in shared, with those projects. enrolled = the records left the feature folders.
 *   With `showAbsent` a listed project without its folder does not hide the others: it is named in `absent`.
 */
export function enrolledFeatures(root, { showAbsent = false } = {}) {
  const none = { byCode: new Map(), shared: new Map() };
  if (!existsSync(join(root, '.compose', 'roadmap-portfolio.json'))) return { enrolled: false, ...none, fault: null };
  const since = Date.now() - SETTLED_MS;
  const now = looked(() => {
    const real = realpathSync(root);
    return { root: real, settings: ['roadmap-portfolio.json', 'compose.json'].map((name) => settingStamp(join(real, '.compose', name))) };
  });
  const key = now && JSON.stringify([now.root, showAbsent]);
  if (now && looked(() => unchanged(kept.get(key), now))) return handedOut(kept.get(key).reading);
  kept.delete(key);
  const memory = now && { since, last: keptRecords.get(now.root) ?? new Map(), next: new Map() };
  let catalog;
  try {
    catalog = readRecords(root, showAbsent, memory);
  } catch (error) {
    console.warn('[roadmap] enrolled roadmap unreadable:', error.message);
    return { enrolled: true, ...none, fault: ROADMAP_UNREADABLE };
  }
  const reading = readingOf(catalog);
  if (!now || !catalog) return reading;
  memory.next.forEach(frozen);
  keptRecords.set(now.root, memory.next);
  if (!settled([...now.settings, ...catalog.recordVersions.values()], since)) return reading;
  catalog.plans.forEach(({ items }) => items.forEach(frozen));
  kept.set(key, { settings: now.settings, versions: catalog.recordVersions, portfolio: catalog.portfolio, reading });
  return handedOut(reading);
}

function readingOf(catalog) {
  const byCode = new Map(), shared = new Map();
  const holders = new Map();
  for (const { project, items } of catalog?.plans ?? []) {
    // Codes first: an earlier name never hides the item that has the name today.
    const names = [...items.map((item) => [item.code, item]), ...items.flatMap((item) => (item.aliases ?? []).map((name) => [name, item]))];
    for (const [name, item] of names) {
      const full = project + ':' + name;
      if (byCode.has(full)) continue;
      byCode.set(full, item);
      holders.set(name, [...(holders.get(name) ?? []), [project, item]]);
    }
  }
  for (const [name, found] of holders) {
    if (found.length === 1) byCode.set(name, found[0][1]);
    else shared.set(name, Object.freeze(found.map(([project]) => project).sort()));
  }
  const absent = (catalog?.portfolio.projects ?? []).filter((one) => one.absent).map((one) => one.name);
  return { enrolled: Boolean(catalog?.enrollment), byCode, shared, fault: null, ...(absent.length && { absent: Object.freeze(absent) }) };
}
