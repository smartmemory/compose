/**
 * unreadable-start.js: is there a record of this feature that nobody can read? (C9-G12-7)
 *
 * A build works from the record of its feature and writes it back. With a feature.json that is there and cannot be read it
 * would start from nothing and put a new record in its place, so every start asks here: the page, "Build all", the phone, a
 * request, a retry, a resume, GSD and the terminal. No record at all is another answer: a first build makes one.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { REPAIR_RECORD, UnreadableRecord, unreadableRecord } from './feature-json.js';
import { resolveFeaturesPath } from './project-paths.js';

/** The file and the reason, or null. The records of an enrolled roadmap live in the shared plan, not in the folder. */
export function unreadableFor(cwd, code) {
  if (!code || /[\\/]/.test(code) || code.startsWith('.') || code.startsWith('_anon_')) return null;
  if (existsSync(join(cwd, '.compose', 'roadmap-portfolio.json'))) return null;
  return unreadableRecord(cwd, code, resolveFeaturesPath(cwd));
}

/** The refusal in full, the same at every door. */
export const unreadableWords = (fault) => `${fault}. ${REPAIR_RECORD} Nothing was started.`;

/** Refuse a start on such a record. The words "Refusing to start" are read by the start route, which answers 409. */
export function refuseOnUnreadableRecord(cwd, code) {
  const fault = unreadableFor(cwd, code);
  if (fault) throw new UnreadableRecord(`Refusing to start: ${unreadableWords(fault)}`);
}
