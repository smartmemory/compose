/** The statuses of the work items of one project, read from its own item list (shown-status.js says what for). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileVersion } from './roadmap-reader/file-version.js';
import { itemStatusIn, statusesByCode } from './shown-status.js';

const read = new Map(); // file → { version, statuses }: the pages ask every few seconds

function statusesIn(file) {
  const version = fileVersion(file);
  if (!version) return new Map();
  if (read.get(file)?.version === version) return read.get(file).statuses;
  let statuses = new Map();
  try {
    statuses = statusesByCode(JSON.parse(readFileSync(file, 'utf8')).items ?? []);
  } catch (error) {
    console.warn(`[roadmap] WARNING: the item statuses of ${file} could not be read, the statuses of the records are shown: ${error.message}`);
  }
  read.set(file, { version, statuses });
  return statuses;
}

export const itemStatusOf = (root, project) => itemStatusIn(statusesIn(join(root, '.compose', 'data', 'vision-state.json')), project);
