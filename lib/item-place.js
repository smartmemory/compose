/**
 * item-place.js: where the plan of this checkout has a work item whose record is not on disk (C9-G12-4, C9-G12-6).
 *
 * Read from the files each time and never stored: after switching back to the other branch the item is whole again.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { moduleOwnedCodes } from '../server/project-model.js';
import { itemCode, notHereWords } from './item-record.js';
import { readFeature } from './feature-json.js';
import { readDocument } from './key-files.js';
import { relForDisplay, resolveFeaturesPath, resolveRoadmapPath } from './project-paths.js';
import { parseRoadmap } from './roadmap-parser.js';
import { enrolledFeatures } from './roadmap-reader/enrolled-feature.js';

/** The way on, after `notHereWords`. */
export const BACK_FIRST = 'Bring them back first, or make a new item for the work. Nothing was started.';

const read = new Map(); // roadmap path -> { stamp, rows }, so a list that is asked for often reads the text once

/** The lines of the roadmap text by code: rows of a table and headings that start with a code. Null when it cannot be read. */
function rowsOf(root) {
  const path = resolveRoadmapPath(root), file = statSync(path, { throwIfNoEntry: false });
  if (!file) return new Map();
  const stamp = [file.ino, file.mtimeMs, file.size].join(':');
  if (read.get(path)?.stamp === stamp) return read.get(path).rows;
  let rows;
  try {
    const text = readDocument(path);
    rows = new Map([...text.matchAll(/^#{2,6}\s+([A-Za-z][\w-]*\d)\b/gm)].map(([, code]) => [code, { code }]));
    for (const row of parseRoadmap(text)) rows.set(row.code, row);
  } catch (error) {
    console.warn(`[roadmap] WARNING: ${path} could not be read, so nobody can tell which items are missing from it: ${error.message}`);
    return null;
  }
  read.set(path, { stamp, rows });
  return rows;
}

function configOf(root) {
  try { return JSON.parse(readFileSync(join(root, '.compose', 'compose.json'), 'utf8')); } catch { return {}; } // no settings: no member projects
}

/**
 * Asks for one item after the other, over one reading of the plan. An item that never had a folder, a record that is there and
 * a plan that cannot be read all answer null.
 * @param {string} root
 * @returns {(item: object, code?: string) => { at: 'gone' } | { at: 'line', row: object } | { at: 'member' } | null}
 *   gone: it was read from a feature folder before, and neither its record nor its line is here now. line: the roadmap text has
 *   it and it has no record. member: a project below this one keeps it.
 */
export function itemPlaces(root) {
  const dir = resolveFeaturesPath(root), shown = relForDisplay(root, dir);
  let plan, rows, members;
  return (item, code = itemCode(item)) => {
    if (typeof code !== 'string' || !code || /[\\/]/.test(code) || code.startsWith('.') || code.startsWith('_anon_')) return null;
    if (existsSync(join(dir, code, 'feature.json'))) return null;
    plan ??= enrolledFeatures(root);
    if (plan.fault || plan.byCode.has(code) || plan.shared.has(code)) return null;
    members ??= moduleOwnedCodes(root, configOf(root));
    if (members.has(code)) return { at: 'member' };
    if (!plan.enrolled) {
      if (rows === undefined) rows = rowsOf(root);
      if (rows === null) return null;
      if (rows.has(code)) return { at: 'line', row: rows.get(code) };
    }
    const hadFolder = Boolean(item?.scannedStatus) || (item?.files ?? []).some((file) => String(file).startsWith(`${shown}/${code}/`));
    return item?.record || (hadFolder && !existsSync(join(dir, code))) ? { at: 'gone' } : null;
  };
}

/** The loose item of the project's own item list that carries this code, or null. */
export function looseItem(cwd, code) {
  const file = join(cwd, '.compose', 'data', 'vision-state.json');
  if (!existsSync(file)) return null;
  const items = JSON.parse(readFileSync(file, 'utf8')).items ?? [];
  return items.find((item) => item.lifecycle?.featureCode === code) ?? items.find((item) => item.id === code)
    ?? items.find((item) => item.featureCode === code) ?? null;
}

/** A killed item stays closed even before its first feature record. Killing
 * just a run at its approval is different: that leaves the item planned. */
export function itemStartFault(cwd, code, item) {
  if (!code || /[\\/]/.test(code) || code.startsWith('.') || code.startsWith('_anon_')) return null;
  const place = item && itemPlaces(cwd)(item, code);
  if (place?.at === 'gone') return `${notHereWords(code)} ${BACK_FIRST}`;
  // A dropped item stays dropped while another product's folder is missing. One without a record here may be dropped in that one.
  const plan = enrolledFeatures(cwd, { showAbsent: true });
  if (plan.absent && plan.enrolled && !plan.byCode.has(code))
    console.warn(`[build] WARNING: whether ${code} was dropped from the plan could not be read, because the roadmap folder of ${plan.absent.join(', ')} is missing.`);
  const record = plan.enrolled ? plan.byCode.get(code) : readFeature(cwd, code, resolveFeaturesPath(cwd), () => {});
  const status = record?.status ?? place?.row?.status;
  if (String(status).toUpperCase() === 'KILLED' || (!record && (item?.status === 'killed' || item?.lifecycle?.currentPhase === 'killed'))) {
    const reason = record ? 'is dropped from the plan' : 'was killed';
    return `${code} ${reason}, and that is final. Make a new item for more work. Nothing was started.`;
  }
  return null;
}

export function notHereFault(cwd, code) {
  let item;
  try { item = looseItem(cwd, code); }
  catch (error) {
    console.warn(`[build] WARNING: the item list could not be read: ${error.message}`);
    return `The item list could not be read to check whether ${code} was closed. Check vision-state.json. Nothing was started.`;
  }
  return itemStartFault(cwd, code, item);
}

/** Refuse such a start. The words "Refusing to start" are read by the start route, which answers 409. */
export function refuseNotHere(cwd, code) {
  const fault = notHereFault(cwd, code);
  if (fault) throw new Error(`Refusing to start: ${fault}`);
}

/** The items as a page gets them: one that is not in this checkout says so (`notHere`). */
export function withPlace(root, items) {
  const placeOf = itemPlaces(root);
  return items.map((item) => (placeOf(item)?.at === 'gone' ? { ...item, notHere: true } : item));
}
