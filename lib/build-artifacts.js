/** Finalization for the documents of one build. */
import { mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { uncommittedRecords } from './build-changes.js';
import { replaceFile } from './replace-file.js';

/** Prefer the terminal response. Completed flows can already be gone from
 * the engine. Capture the audit before taking the last Git inventory. */
export async function writeBuildAudit({ cwd, folder, response, stratum }) {
  try {
    const audit = response.trace ? response : await stratum.audit(response.runId);
    const path = join(folder, 'audit.json');
    mkdirSync(folder, { recursive: true });
    replaceFile(path, JSON.stringify(audit, null, 2), { flush: true });
    console.log(`Audit trace written to ${relative(cwd, path)}`);
  } catch (err) {
    console.warn(`Warning: could not write audit trace: ${err.message}`);
  }
}

export function outstandingBuildRecords(root, folder, contextDir, roadmap, listed) {
  return uncommittedRecords(root, [
    join(folder, 'feature.json'), join(folder, 'audit.json'),
    join(dirname(folder), 'INDEX.md'), join(contextDir, 'decisions.md'), roadmap,
  ], listed);
}
