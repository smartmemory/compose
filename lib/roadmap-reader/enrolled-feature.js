// The features of an enrolled roadmap by code, for readers that otherwise know only the feature folders and ROADMAP.md
// (Validate, QA scope). A roadmap that cannot be read is said, never taken for "not there".
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readPortfolio } from './snapshot.js';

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

/**
 * @param {string} root
 * @returns {{ enrolled: boolean, byCode: Map<string, object>, shared: Map<string, string[]>, fault: string|null }}
 *   byCode holds each record under its code and its earlier names, alone and as project:name. A name that means records of
 *   several projects is not in byCode but in shared, with those projects. enrolled = the records left the feature folders.
 *   With `showAbsent` a listed project without its folder does not hide the others: it is named in `absent`.
 */
export function enrolledFeatures(root, { showAbsent = false } = {}) {
  const byCode = new Map(), shared = new Map();
  if (!existsSync(join(root, '.compose', 'roadmap-portfolio.json'))) return { enrolled: false, byCode, shared, fault: null };
  let catalog;
  try {
    catalog = readPortfolio(root, undefined, undefined, showAbsent);
  } catch (error) {
    console.warn('[roadmap] enrolled roadmap unreadable:', error.message);
    return { enrolled: true, byCode, shared, fault: ROADMAP_UNREADABLE };
  }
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
    else shared.set(name, found.map(([project]) => project).sort());
  }
  const absent = (catalog?.portfolio.projects ?? []).filter((one) => one.absent).map((one) => one.name);
  return { enrolled: Boolean(catalog?.enrollment), byCode, shared, fault: null, ...(absent.length && { absent }) };
}
