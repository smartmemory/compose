// The plan project with page files, one feature whose record names its changed files, and a current build record for it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { preparePlanProject } from './v21-plan-paths-project.js';

export function prepareScopeProject(root) {
  preparePlanProject(root);
  const put = (name, text) => {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  put('pages/exports/index.tsx', 'export default function Exports() { return null; }\n');
  put('pages/exports/[id].tsx', 'export default function Export() { return null; }\n');
  put('lib/region.ts', "export const region = 'eu';\n");
  const recordFile = join(root, 'docs/features/EXPORT-STORE-1/feature.json');
  const record = JSON.parse(readFileSync(recordFile, 'utf8'));
  record.filesChanged = ['pages/exports/[id].tsx', 'lib/region.ts'];
  writeFileSync(recordFile, JSON.stringify(record, null, 2));
  put('.compose/data/active-build.json', JSON.stringify({ featureCode: 'EXPORT-STORE-1', status: 'running',
    startedAt: new Date().toISOString(), pid: process.pid, steps: [] }));
}
