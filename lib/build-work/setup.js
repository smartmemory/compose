/** Carry repository policy and explicit working inputs without importing personal project state. */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { line } from './git.js';
import { carryPolicy } from './git-settings.js';
import { checkInputs, regularPath, releaseInputs, seed } from './inputs.js';
import { prepareModules } from './modules.js';
import { assertOwned, checkpoint } from './record.js';

export { carryPolicy, checkInputs, regularPath, releaseInputs };

export async function prepareInputs(work, { inputs = [], signal } = {}) {
  assertOwned(work);
  const records = [...new Set(inputs)].map(path => seed(work, path));
  checkpoint(work, 'setup', { inputs: records });
  const exclude = line(work.root, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
  mkdirSync(dirname(exclude), { recursive: true });
  appendFileSync(exclude, '\n.compose/data/\n.compose/routing/\nnode_modules/\n');
  await prepareModules(work, signal);
  checkpoint(work, 'working');
}
