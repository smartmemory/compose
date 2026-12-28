/**
 * unfinished-files.js: take away, when a project is opened, the new texts that a killed process left beside the files it was saving.
 * The files themselves are whole (lib/replace-file.js); the next save of the same file takes such a rest away too.
 */

import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { DEFAULT_RECORDS_ROOT } from '../lib/fluid/record-store.js';
import { removeUnfinished } from '../lib/replace-file.js';
import { resolveProjectPath } from './project-root.js';

/** A folder and the folders below it, `depth` levels deep. Links are not followed. */
function clear(folder, depth) {
  removeUnfinished(folder);
  if (depth === 0) return;
  let entries;
  try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; } // no such folder in this project
  for (const entry of entries) if (entry.isDirectory()) clear(join(folder, entry.name), depth - 1);
}

/** Every folder Compose saves files in. Runs in the context of the project. */
export function clearUnfinished(root) {
  const files = ['roadmap', 'ideabox'].map((key) => dirname(resolveProjectPath(key)));
  for (const folder of new Set([root, resolveProjectPath('docs'), resolveProjectPath('journal'), resolveProjectPath('context'), ...files])) clear(folder, 0);
  clear(join(root, '.compose'), 2);
  clear(join(root, 'pipelines'), 1);
  clear(resolveProjectPath('features'), 2);
  clear(join(root, DEFAULT_RECORDS_ROOT), 1); // ideas
  clear(join(root, 'docs/judgment'), 3); // decisions
}
