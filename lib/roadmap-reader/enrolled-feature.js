// The features of an enrolled roadmap by code, for readers that otherwise know only the feature folders and ROADMAP.md
// (Validate, QA scope). A roadmap that cannot be read is said, never taken for "not there".
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readPortfolio } from './snapshot.js';

export const ROADMAP_UNREADABLE = 'The enrolled roadmap cannot be read right now.';

/** Why a completion finds no feature folder for `code`: it is unknown, or it is kept in the enrolled roadmap. */
export function noFeatureFolder(root, code) {
  const { byCode, fault } = enrolledFeatures(root);
  if (byCode.has(code)) return `feature "${code}" is kept in the enrolled roadmap, so its completion is recorded there: open it in Roadmap, ` +
    `"Record completed work", or run compose roadmap complete ${code}`;
  return `feature "${code}" not found` + (fault ? '. ' + fault : '');
}

/**
 * @param {string} root
 * @returns {{ enrolled: boolean, byCode: Map<string, object>, fault: string|null }}
 *   byCode holds each record under its code and its earlier names; enrolled = the records left the feature folders.
 */
export function enrolledFeatures(root) {
  const byCode = new Map();
  if (!existsSync(join(root, '.compose', 'roadmap-portfolio.json'))) return { enrolled: false, byCode, fault: null };
  let catalog;
  try {
    catalog = readPortfolio(root);
  } catch (error) {
    console.warn('[roadmap] enrolled roadmap unreadable:', error.message);
    return { enrolled: true, byCode, fault: ROADMAP_UNREADABLE };
  }
  const items = (catalog?.plans ?? []).flatMap((plan) => plan.items);
  for (const item of items) byCode.set(item.code, item);
  for (const item of items) for (const name of item.aliases ?? []) if (!byCode.has(name)) byCode.set(name, item);
  return { enrolled: Boolean(catalog?.enrollment), byCode, fault: null };
}
