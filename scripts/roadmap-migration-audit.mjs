// Inventory only. Emit private JSON to stdout, never write source records or inferred links.
import { migrationAudit } from '../lib/roadmap-migration-audit.js';
import { previewImport } from '../lib/roadmap-import.js';
export { migrationAudit };
import { resolve } from 'node:path';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { pathToFileURL } from 'node:url';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , root, mode] = process.argv;
  if (!root || process.argv.length > 4 || (mode && mode !== '--preview'))
    throw new Error('Usage: node scripts/roadmap-migration-audit.mjs PROJECT_ROOT [--preview]');
  const { data } = capture(resolve(root));
  const report = mode
    ? previewImport({ workspace: data.workspace, project: data.project, items: [] }, data)
    : migrationAudit(data);
  console.log(JSON.stringify(report, null, 2));
}
