/**
 * design-session-file.js — the file that holds the saved design conversations.
 *
 * A missing or empty file is a clean start. A file that is there but cannot be read or is damaged is the
 * person's own work: it is never taken as "nothing saved", because the next save would write over it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replaceFileSync } from '../lib/fenced-file.js';

const FILENAME = 'design-sessions.json';
/** A save blocks the event loop while it waits for another writer, so it gives up early and the person is told. */
const LOCK_TIMEOUT_MS = 2_000;

export const UNREADABLE_TEXT = 'The file with your saved designs cannot be read. Compose left it as it is and saves no designs until it is repaired. '
  + 'The terminal where Compose runs shows which file it is.';
export const NOT_SAVED_TEXT = 'Compose could not save this design, so your last entry was not kept. Check the free space and the rights of the project data folder, then try again.';

function designError(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isSession = (value) => isRecord(value) && Array.isArray(value.messages) && Array.isArray(value.decisions);

/** The saved designs, or an error that says why the text is not a design file. */
function parseDesigns(raw) {
  const parsed = JSON.parse(raw);
  if (!isRecord(parsed)) throw new Error('it holds no designs');
  const features = parsed.features ?? {};
  if (!isRecord(features)) throw new Error('its feature designs are not a list by name');
  const product = parsed.product ?? null;
  const wrong = [['product design', product], ...Object.entries(features)].find(([, session]) => session !== null && !isSession(session));
  if (wrong) throw new Error(`the ${wrong[0]} has no messages or no decisions`);
  const earlier = parsed.earlier ?? [];
  if (!Array.isArray(earlier) || !earlier.every(isSession)) throw new Error('its earlier designs are not a list of designs');
  // A null prototype keeps a feature name such as "constructor" from finding something that is not a design.
  return { product, features: Object.assign(Object.create(null), features), earlier };
}

/**
 * `earlier` holds the completed designs that a new one took the place of, oldest first.
 * @returns {{ product: object|null, features: Record<string, object>, earlier: object[] }}
 */
export function readDesigns(dataDir) {
  const file = join(dataDir, FILENAME);
  try {
    const raw = readFileSync(file, 'utf-8');
    if (raw.trim()) return parseDesigns(raw);
    console.warn(`[design] WARNING ${file} is empty. Compose starts without saved designs.`);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`[design] WARNING ${file} cannot be read (${error.message}). It was left as it is. Repair it or move it away, then try again.`);
      throw designError('DESIGNS_UNREADABLE', UNREADABLE_TEXT, error);
    }
  }
  return { product: null, features: Object.create(null), earlier: [] };
}

/**
 * Save what `change` makes of the designs that are in the file now. No other writer comes between the two, so nothing that
 * was saved elsewhere is lost. When `change` refuses, nothing is written.
 * @returns the designs as they are saved
 */
export function updateDesigns(dataDir, change) {
  let designs; let refused = null;
  try {
    replaceFileSync(join(dataDir, FILENAME), () => {
      try {
        designs = change(readDesigns(dataDir));
      } catch (error) {
        refused = error;
        throw error;
      }
      return JSON.stringify(designs, null, 2);
    }, { timeoutMs: LOCK_TIMEOUT_MS });
    return designs;
  } catch (error) {
    if (error === refused) throw error;
    console.error(`[design] WARNING the designs could not be saved: ${error.message}`);
    throw designError('DESIGNS_NOT_SAVED', NOT_SAVED_TEXT, error);
  }
}
